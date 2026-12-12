//! Port of `src/libraries/math/Uint128x128Math.sol`: `log2` and `pow` on 128.128 fixed point.

use crate::bitmath::most_significant_bit;
use crate::constants::SCALE;
use crate::error::Error;
use crate::i256::I256;
use crate::u256::U256;

/// `LOG_SCALE_OFFSET` = 127
pub const LOG_SCALE_OFFSET: u32 = 127;
/// `LOG_SCALE` = 2^127
pub const LOG_SCALE: U256 = U256([0, 1u64 << 63, 0, 0]);
/// `LOG_SCALE_SQUARED` = 2^254
pub const LOG_SCALE_SQUARED: U256 = U256([0, 0, 0, 1u64 << 62]);

/// `Uint128x128Math.log2(uint256 x) returns (int256)`.
///
/// Binary logarithm of a 128.128 number, as a signed 128.128 number. Same iterative approximation,
/// same quirks: `log2(1)` returns `-128` (not `-128 * 2^128`), `log2(0)` reverts with `LogUnderflow`.
pub const fn log2(x: U256) -> Result<I256, Error> {
    if x.0[0] == 1 && x.0[1] == 0 && x.0[2] == 0 && x.0[3] == 0 {
        return Ok(I256::from_i64(-128));
    }
    if x.is_zero() {
        return Err(Error::LogUnderflow);
    }

    let mut x = x.shr(1);

    // unchecked { ... }
    let sign: I256;
    if x.ge(LOG_SCALE) {
        sign = I256::from_i64(1);
    } else {
        sign = I256::from_i64(-1);
        x = LOG_SCALE_SQUARED.evm_div(x);
    }

    let n = most_significant_bit(x.shr(LOG_SCALE_OFFSET)) as u32;

    let mut result = I256::from_i64(n as i64).shl(LOG_SCALE_OFFSET);

    let mut y = x.shr(n);

    if !matches!(y.cmp_const(LOG_SCALE), core::cmp::Ordering::Equal) {
        // for (int256 delta = int256(1 << (LOG_SCALE_OFFSET - 1)); delta > 0; delta >>= 1)
        let mut k: u32 = LOG_SCALE_OFFSET; // delta = 2^(k-1), k = 127 down to 1
        while k > 0 {
            k -= 1;
            y = y.wrapping_mul(y).shr(LOG_SCALE_OFFSET);
            if y.ge(U256::pow2(LOG_SCALE_OFFSET + 1)) {
                result = result.wrapping_add(I256(U256::pow2(k)));
                y = y.shr(1);
            }
        }
    }

    result = result.wrapping_mul(sign).shl(1);
    Ok(result)
}

/// `Uint128x128Math.pow(uint256 x, int256 y) returns (uint256)`.
///
/// `x^y` for a 128.128 `x` and an integer `y`; only `|y| < 2^20` can succeed. Reverts with
/// `PowUnderflow` when `|y| >= 2^20` or the intermediate result reaches zero. Same square-and-multiply
/// sequence as the Solidity assembly, with the same truncating `shr(128, mul(a, b))` steps.
pub const fn pow(x: U256, y: I256) -> Result<U256, Error> {
    let mut invert = false;

    if y.0.is_zero() {
        return Ok(SCALE);
    }

    let mut abs_y = y.0;
    if y.is_negative() {
        abs_y = U256::ZERO.wrapping_sub(abs_y);
        invert = !invert;
    }

    let mut result = U256::ZERO;

    if abs_y.lt(U256::from_u64(0x100000)) {
        result = SCALE;
        let mut squared = x;
        if x.gt(U256::from_u128(u128::MAX)) {
            squared = U256::MAX.evm_div(squared);
            invert = !invert;
        }

        let bits = abs_y.0[0];
        if bits & 0x1 != 0 {
            result = result.wrapping_mul(squared).shr(128);
        }
        let mut i: u32 = 1;
        while i < 20 {
            squared = squared.wrapping_mul(squared).shr(128);
            if bits & (1u64 << i) != 0 {
                result = result.wrapping_mul(squared).shr(128);
            }
            i += 1;
        }
    }

    // revert if y is too big or if x^y underflowed
    if result.is_zero() {
        return Err(Error::PowUnderflow);
    }

    Ok(if invert { U256::MAX.evm_div(result) } else { result })
}
