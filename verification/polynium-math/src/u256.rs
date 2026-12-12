//! A small, dependency-free unsigned 256-bit integer with EVM semantics.
//!
//! Four little-endian `u64` limbs. Operations named `wrapping_*` behave like EVM opcodes
//! (`add`, `sub`, `mul` modulo 2^256); `shl`/`shr` return zero for shifts of 256 or more, like the
//! EVM; `evm_div` returns zero for a zero divisor, like the EVM `div` opcode. Division is schoolbook
//! (one bit per step), chosen for being easy to read and to prove, not for speed.

use core::cmp::Ordering;

/// Unsigned 256-bit integer, limbs little-endian (`.0[0]` is the least significant 64 bits).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Hash)]
pub struct U256(pub [u64; 4]);

impl U256 {
    pub const ZERO: U256 = U256([0, 0, 0, 0]);
    pub const ONE: U256 = U256([1, 0, 0, 0]);
    pub const MAX: U256 = U256([u64::MAX, u64::MAX, u64::MAX, u64::MAX]);

    pub const fn from_u64(v: u64) -> U256 {
        U256([v, 0, 0, 0])
    }

    pub const fn from_u128(v: u128) -> U256 {
        U256([v as u64, (v >> 64) as u64, 0, 0])
    }

    /// The low 128 bits (Solidity `uint128(x)` truncation).
    pub const fn low_u128(self) -> u128 {
        (self.0[0] as u128) | ((self.0[1] as u128) << 64)
    }

    /// The high 128 bits.
    pub const fn high_u128(self) -> u128 {
        (self.0[2] as u128) | ((self.0[3] as u128) << 64)
    }

    /// Builds a value from its high and low 128-bit halves.
    pub const fn from_halves(high: u128, low: u128) -> U256 {
        U256([low as u64, (low >> 64) as u64, high as u64, (high >> 64) as u64])
    }

    pub const fn is_zero(self) -> bool {
        self.0[0] == 0 && self.0[1] == 0 && self.0[2] == 0 && self.0[3] == 0
    }

    /// True when the value fits in 128 bits.
    pub const fn fits_u128(self) -> bool {
        self.0[2] == 0 && self.0[3] == 0
    }

    /// Bit `i` (0 = least significant), for `i < 256`; false otherwise.
    pub const fn bit(self, i: u32) -> bool {
        if i >= 256 {
            return false;
        }
        (self.0[(i / 64) as usize] >> (i % 64)) & 1 == 1
    }

    /// `self | (1 << i)` for `i < 256`.
    pub const fn with_bit(self, i: u32) -> U256 {
        let mut r = self;
        if i < 256 {
            r.0[(i / 64) as usize] |= 1u64 << (i % 64);
        }
        r
    }

    pub const fn overflowing_add(self, rhs: U256) -> (U256, bool) {
        let mut r = [0u64; 4];
        let mut carry = false;
        let mut i = 0;
        while i < 4 {
            let (s1, c1) = self.0[i].overflowing_add(rhs.0[i]);
            let (s2, c2) = s1.overflowing_add(carry as u64);
            r[i] = s2;
            carry = c1 || c2;
            i += 1;
        }
        (U256(r), carry)
    }

    /// EVM `add`: sum modulo 2^256.
    pub const fn wrapping_add(self, rhs: U256) -> U256 {
        self.overflowing_add(rhs).0
    }

    /// Checked add, `None` on overflow (Solidity checked `+`).
    pub const fn checked_add(self, rhs: U256) -> Option<U256> {
        let (r, o) = self.overflowing_add(rhs);
        if o {
            None
        } else {
            Some(r)
        }
    }

    pub const fn overflowing_sub(self, rhs: U256) -> (U256, bool) {
        let mut r = [0u64; 4];
        let mut borrow = false;
        let mut i = 0;
        while i < 4 {
            let (d1, b1) = self.0[i].overflowing_sub(rhs.0[i]);
            let (d2, b2) = d1.overflowing_sub(borrow as u64);
            r[i] = d2;
            borrow = b1 || b2;
            i += 1;
        }
        (U256(r), borrow)
    }

    /// EVM `sub`: difference modulo 2^256.
    pub const fn wrapping_sub(self, rhs: U256) -> U256 {
        self.overflowing_sub(rhs).0
    }

    /// Full 512-bit product, returned as `(low, high)`.
    pub const fn full_mul(self, rhs: U256) -> (U256, U256) {
        let a = self.0;
        let b = rhs.0;
        let mut r = [0u64; 8];
        let mut i = 0;
        while i < 4 {
            let mut carry: u128 = 0;
            let mut j = 0;
            while j < 4 {
                // (2^64-1)^2 + 2 * (2^64-1) = 2^128 - 1: never overflows u128.
                let t = (a[i] as u128) * (b[j] as u128) + (r[i + j] as u128) + carry;
                r[i + j] = t as u64;
                carry = t >> 64;
                j += 1;
            }
            r[i + 4] = carry as u64;
            i += 1;
        }
        (U256([r[0], r[1], r[2], r[3]]), U256([r[4], r[5], r[6], r[7]]))
    }

    /// EVM `mul`: product modulo 2^256.
    pub const fn wrapping_mul(self, rhs: U256) -> U256 {
        self.full_mul(rhs).0
    }

    /// EVM `shl`: `self << n`, zero when `n >= 256`.
    pub const fn shl(self, n: u32) -> U256 {
        if n >= 256 {
            return U256::ZERO;
        }
        let limbs = (n / 64) as usize;
        let bits = n % 64;
        let mut r = [0u64; 4];
        let mut i = limbs;
        while i < 4 {
            let src = i - limbs;
            r[i] = self.0[src] << bits;
            if bits > 0 && src > 0 {
                r[i] |= self.0[src - 1] >> (64 - bits);
            }
            i += 1;
        }
        U256(r)
    }

    /// EVM `shr`: `self >> n`, zero when `n >= 256`.
    pub const fn shr(self, n: u32) -> U256 {
        if n >= 256 {
            return U256::ZERO;
        }
        let limbs = (n / 64) as usize;
        let bits = n % 64;
        let mut r = [0u64; 4];
        let mut i = 0;
        while i + limbs < 4 {
            let src = i + limbs;
            r[i] = self.0[src] >> bits;
            if bits > 0 && src + 1 < 4 {
                r[i] |= self.0[src + 1] << (64 - bits);
            }
            i += 1;
        }
        U256(r)
    }

    pub const fn bitand(self, rhs: U256) -> U256 {
        U256([self.0[0] & rhs.0[0], self.0[1] & rhs.0[1], self.0[2] & rhs.0[2], self.0[3] & rhs.0[3]])
    }

    pub const fn bitor(self, rhs: U256) -> U256 {
        U256([self.0[0] | rhs.0[0], self.0[1] | rhs.0[1], self.0[2] | rhs.0[2], self.0[3] | rhs.0[3]])
    }

    /// `2^n` for `n < 256` (zero otherwise).
    pub const fn pow2(n: u32) -> U256 {
        U256::ONE.shl(n)
    }

    /// Schoolbook division of the 512-bit number `high * 2^256 + low` by `d`.
    /// Returns `(quotient_high, quotient_low, remainder)`, or `None` when `d == 0`.
    pub const fn div_rem_wide(high: U256, low: U256, d: U256) -> Option<(U256, U256, U256)> {
        if d.is_zero() {
            return None;
        }
        let mut r = U256::ZERO;
        let mut q_high = U256::ZERO;
        let mut q_low = U256::ZERO;
        let mut k: u32 = 512;
        while k > 0 {
            k -= 1;
            let bit = if k >= 256 { high.bit(k - 256) } else { low.bit(k) };
            // Invariant: r < d. Then 2r + bit < 2d, and 2r + bit - d < d.
            let carry = r.bit(255);
            r = r.shl(1);
            if bit {
                r.0[0] |= 1;
            }
            if carry || r.ge(d) {
                r = r.wrapping_sub(d);
                if k >= 256 {
                    q_high = q_high.with_bit(k - 256);
                } else {
                    q_low = q_low.with_bit(k);
                }
            }
        }
        Some((q_high, q_low, r))
    }

    /// `(self / d, self % d)`, or `None` when `d == 0`.
    pub const fn div_rem(self, d: U256) -> Option<(U256, U256)> {
        match U256::div_rem_wide(U256::ZERO, self, d) {
            Some((_, q, r)) => Some((q, r)),
            None => None,
        }
    }

    /// EVM `div`: `self / d`, zero when `d == 0`.
    pub const fn evm_div(self, d: U256) -> U256 {
        match self.div_rem(d) {
            Some((q, _)) => q,
            None => U256::ZERO,
        }
    }

    /// EVM `mulmod`: `(a * b) % m` with a full 512-bit product, zero when `m == 0`.
    pub const fn mulmod(a: U256, b: U256, m: U256) -> U256 {
        let (lo, hi) = a.full_mul(b);
        match U256::div_rem_wide(hi, lo, m) {
            Some((_, _, r)) => r,
            None => U256::ZERO,
        }
    }

    /// Unsigned comparison, usable in `const fn`.
    pub const fn cmp_const(self, rhs: U256) -> Ordering {
        let mut i = 4;
        while i > 0 {
            i -= 1;
            if self.0[i] < rhs.0[i] {
                return Ordering::Less;
            }
            if self.0[i] > rhs.0[i] {
                return Ordering::Greater;
            }
        }
        Ordering::Equal
    }

    pub const fn ge(self, rhs: U256) -> bool {
        !matches!(self.cmp_const(rhs), Ordering::Less)
    }

    pub const fn gt(self, rhs: U256) -> bool {
        matches!(self.cmp_const(rhs), Ordering::Greater)
    }

    pub const fn lt(self, rhs: U256) -> bool {
        matches!(self.cmp_const(rhs), Ordering::Less)
    }
}

impl PartialOrd for U256 {
    fn partial_cmp(&self, other: &U256) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for U256 {
    fn cmp(&self, other: &U256) -> Ordering {
        self.cmp_const(*other)
    }
}
