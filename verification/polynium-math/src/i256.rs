//! Signed 256-bit integer as two's complement over [`U256`], with EVM / Solidity semantics.

use crate::error::Error;
use crate::u256::U256;

/// Signed 256-bit integer (two's complement bits in a [`U256`]).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Hash)]
pub struct I256(pub U256);

impl I256 {
    pub const ZERO: I256 = I256(U256::ZERO);
    /// `type(int256).min` = -2^255
    pub const MIN: I256 = I256(U256([0, 0, 0, 1u64 << 63]));
    pub const MINUS_ONE: I256 = I256(U256::MAX);

    pub const fn from_i64(v: i64) -> I256 {
        if v >= 0 {
            I256(U256::from_u64(v as u64))
        } else {
            I256(U256::ZERO.wrapping_sub(U256::from_u64(v.unsigned_abs())))
        }
    }

    pub const fn is_negative(self) -> bool {
        self.0.bit(255)
    }

    /// Two's complement negation modulo 2^256 (`sub(0, x)`).
    pub const fn wrapping_neg(self) -> I256 {
        I256(U256::ZERO.wrapping_sub(self.0))
    }

    pub const fn wrapping_add(self, rhs: I256) -> I256 {
        I256(self.0.wrapping_add(rhs.0))
    }

    /// Product modulo 2^256 (identical bits for signed and unsigned).
    pub const fn wrapping_mul(self, rhs: I256) -> I256 {
        I256(self.0.wrapping_mul(rhs.0))
    }

    /// `self << n` on the two's complement bits (Solidity shifts never revert).
    pub const fn shl(self, n: u32) -> I256 {
        I256(self.0.shl(n))
    }

    /// Absolute value as an unsigned number (2^255 for `MIN`).
    pub const fn unsigned_abs(self) -> U256 {
        if self.is_negative() {
            U256::ZERO.wrapping_sub(self.0)
        } else {
            self.0
        }
    }

    /// Solidity checked `int256 / int256`: truncates toward zero, `Panic(0x12)` on a zero divisor,
    /// `Panic(0x11)` on `type(int256).min / -1`.
    pub const fn checked_div(self, rhs: I256) -> Result<I256, Error> {
        if rhs.0.is_zero() {
            return Err(Error::PanicDivisionByZero);
        }
        if matches!(self.0.cmp_const(I256::MIN.0), core::cmp::Ordering::Equal)
            && matches!(rhs.0.cmp_const(I256::MINUS_ONE.0), core::cmp::Ordering::Equal)
        {
            return Err(Error::PanicOverflow);
        }
        let q = self.unsigned_abs().evm_div(rhs.unsigned_abs());
        if self.is_negative() != rhs.is_negative() {
            Ok(I256(U256::ZERO.wrapping_sub(q)))
        } else {
            Ok(I256(q))
        }
    }

    /// Signed comparison: true when `self > rhs`.
    pub const fn sgt(self, rhs: I256) -> bool {
        match (self.is_negative(), rhs.is_negative()) {
            (false, true) => true,
            (true, false) => false,
            _ => self.0.gt(rhs.0),
        }
    }

    /// The value as `i128` when it fits (test helper).
    pub fn to_i128(self) -> Option<i128> {
        let abs = self.unsigned_abs();
        if !abs.fits_u128() {
            return None;
        }
        let m = abs.low_u128();
        if self.is_negative() {
            if m <= (i128::MAX as u128) + 1 {
                Some((m as i128).wrapping_neg())
            } else {
                None
            }
        } else if m <= i128::MAX as u128 {
            Some(m as i128)
        } else {
            None
        }
    }
}
