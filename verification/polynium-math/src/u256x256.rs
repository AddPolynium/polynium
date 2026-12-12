//! Port of `src/libraries/math/Uint256x256Math.sol` (the functions the bin math calls).
//!
//! The Solidity computes `floor(x * y / d)` with Remco Bloemen's 512-bit trick (modular inverse);
//! this port computes the same quotient with schoolbook 512-by-256 division. The revert conditions
//! are copied exactly: `MulDivOverflow` when the high half of the product is `>= d` (so the result
//! would not fit, or `d == 0` with a non-zero high half), `Panic(0x12)` when `d == 0` otherwise, and
//! `Panic(0x11)` when a round-up step overflows.

use crate::error::Error;
use crate::u256::U256;

/// `Uint256x256Math._getEndOfDivRoundDown` for the 512-bit numerator `prod1 * 2^256 + prod0`.
const fn end_of_div_round_down(denominator: U256, prod0: U256, prod1: U256) -> Result<U256, Error> {
    if prod1.is_zero() {
        // unchecked { result = prod0 / denominator; } still panics on a zero divisor
        return match prod0.div_rem(denominator) {
            Some((q, _)) => Ok(q),
            None => Err(Error::PanicDivisionByZero),
        };
    }
    if prod1.ge(denominator) {
        return Err(Error::MulDivOverflow);
    }
    match U256::div_rem_wide(prod1, prod0, denominator) {
        Some((_, q, _)) => Ok(q),
        None => Err(Error::PanicDivisionByZero), // unreachable: prod1 < denominator implies denominator > 0
    }
}

/// `mulDivRoundDown(x, y, denominator)` = `floor(x * y / denominator)`.
pub const fn mul_div_round_down(x: U256, y: U256, denominator: U256) -> Result<U256, Error> {
    let (prod0, prod1) = x.full_mul(y);
    end_of_div_round_down(denominator, prod0, prod1)
}

/// `mulDivRoundUp(x, y, denominator)` = `ceil(x * y / denominator)`.
pub const fn mul_div_round_up(x: U256, y: U256, denominator: U256) -> Result<U256, Error> {
    let result = match mul_div_round_down(x, y, denominator) {
        Ok(r) => r,
        Err(e) => return Err(e),
    };
    if !U256::mulmod(x, y, denominator).is_zero() {
        return match result.checked_add(U256::ONE) {
            Some(r) => Ok(r),
            None => Err(Error::PanicOverflow),
        };
    }
    Ok(result)
}

/// `mulShiftRoundDown(x, y, offset)` = `floor(x * y / 2^offset)`.
pub const fn mul_shift_round_down(x: U256, y: U256, offset: u8) -> Result<U256, Error> {
    let (prod0, prod1) = x.full_mul(y);
    let mut result = U256::ZERO;
    if !prod0.is_zero() {
        result = prod0.shr(offset as u32);
    }
    if !prod1.is_zero() {
        // Make sure the result is less than 2^256.
        if prod1.ge(U256::pow2(offset as u32)) {
            return Err(Error::MulShiftOverflow);
        }
        // unchecked { result += prod1 << (256 - offset); }
        result = result.wrapping_add(prod1.shl(256 - offset as u32));
    }
    Ok(result)
}

/// `mulShiftRoundUp(x, y, offset)` = `ceil(x * y / 2^offset)`.
pub const fn mul_shift_round_up(x: U256, y: U256, offset: u8) -> Result<U256, Error> {
    let result = match mul_shift_round_down(x, y, offset) {
        Ok(r) => r,
        Err(e) => return Err(e),
    };
    if !U256::mulmod(x, y, U256::pow2(offset as u32)).is_zero() {
        return match result.checked_add(U256::ONE) {
            Some(r) => Ok(r),
            None => Err(Error::PanicOverflow),
        };
    }
    Ok(result)
}

/// `shiftDivRoundDown(x, offset, denominator)` = `floor(x * 2^offset / denominator)`.
pub const fn shift_div_round_down(x: U256, offset: u8, denominator: U256) -> Result<U256, Error> {
    let prod0 = x.shl(offset as u32);
    // unchecked { prod1 = x >> (256 - offset); } (a shift by 256 gives 0)
    let prod1 = x.shr(256 - offset as u32);
    end_of_div_round_down(denominator, prod0, prod1)
}

/// `shiftDivRoundUp(x, offset, denominator)` = `ceil(x * 2^offset / denominator)`.
pub const fn shift_div_round_up(x: U256, offset: u8, denominator: U256) -> Result<U256, Error> {
    let result = match shift_div_round_down(x, offset, denominator) {
        Ok(r) => r,
        Err(e) => return Err(e),
    };
    if !U256::mulmod(x, U256::pow2(offset as u32), denominator).is_zero() {
        return match result.checked_add(U256::ONE) {
            Some(r) => Ok(r),
            None => Err(Error::PanicOverflow),
        };
    }
    Ok(result)
}
