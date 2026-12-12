//! Sampled checks of the properties in ../PROPERTIES.md that are cheap to sample. Random sampling
//! is evidence, not proof; the proofs are what the Aristotle runs are for. P3, P4 and P6 are
//! evaluated exhaustively by `examples/scan.rs` instead.

use polynium_math::constants::{MAX_FEE, PRECISION, SCALE};
use polynium_math::price::{get_base, get_exponent, get_price_from_id};
use polynium_math::{fee, u128x128, Error, U256};

/// xorshift64*: deterministic, dependency-free.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn u128_bits(&mut self) -> u128 {
        let b = self.next() % 129;
        let v = ((self.next() as u128) << 64) | self.next() as u128;
        if b == 0 {
            0
        } else {
            v >> (128 - b)
        }
    }
}

fn ceil_div(n: U256, d: U256) -> U256 {
    let (q, r) = n.div_rem(d).unwrap();
    if r.is_zero() {
        q
    } else {
        q.wrapping_add(U256::ONE)
    }
}

#[test]
fn p1_base_exact_and_bounded() {
    for s in 0..=u16::MAX {
        let want = SCALE.wrapping_add(U256::from_u64(s as u64).shl(128).div_rem(U256::from_u64(10_000)).unwrap().0);
        assert_eq!(get_base(s), want);
        if (1..=200).contains(&s) {
            assert!(get_base(s) > SCALE && get_base(s) < U256::pow2(129));
        }
    }
}

#[test]
fn p2_exponent_exact() {
    for id in (0u32..1 << 24).step_by(997).chain([0, (1 << 23) - 1, 1 << 23, (1 << 24) - 1]) {
        assert_eq!(get_exponent(id), id as i64 - (1 << 23));
    }
}

#[test]
fn p5_center_bin_is_one() {
    for s in 0..=u16::MAX {
        assert_eq!(get_price_from_id(1 << 23, s), Ok(SCALE));
    }
}

#[test]
fn p7_log2_fails_only_at_zero() {
    let mut r = Rng(7);
    assert_eq!(u128x128::log2(U256::ZERO), Err(Error::LogUnderflow));
    for _ in 0..20_000 {
        let x = U256::from_halves(r.u128_bits(), r.u128_bits());
        if !x.is_zero() {
            assert!(u128x128::log2(x).is_ok());
        }
    }
}

#[test]
fn p9_to_p13_fees() {
    let mut r = Rng(42);
    for k in 0..50_000u64 {
        let a = if k % 97 == 0 { u128::MAX } else { r.u128_bits() };
        let f = match k % 5 {
            0 => MAX_FEE,
            1 => 0,
            _ => (r.next() as u128) % (MAX_FEE + 1),
        };
        let (au, fu) = (U256::from_u128(a), U256::from_u128(f));
        let p = U256::from_u128(PRECISION);

        // P10
        let from = fee::get_fee_amount_from(a, f).unwrap();
        assert_eq!(U256::from_u128(from), ceil_div(au.wrapping_mul(fu), p));
        assert!(U256::from_u128(from) <= ceil_div(au, U256::from_u64(10)) && from <= a);

        // P11
        let on_top = fee::get_fee_amount(a, f).unwrap();
        assert_eq!(U256::from_u128(on_top), ceil_div(au.wrapping_mul(fu), p.wrapping_sub(fu)));

        // P12
        let comp = fee::get_composition_fee(a, f).unwrap();
        assert!(U256::from_u128(comp) <= au.wrapping_mul(U256::from_u64(11)).div_rem(U256::from_u64(100)).unwrap().0);

        // P9
        let big = MAX_FEE + 1 + (r.next() as u128);
        assert_eq!(fee::get_fee_amount_from(a, big), Err(Error::FeeTooLarge));
        assert_eq!(fee::get_fee_amount(a, big), Err(Error::FeeTooLarge));
        assert_eq!(fee::get_composition_fee(a, big), Err(Error::FeeTooLarge));

        // P13
        let share = (r.next() as u128) % 2_501;
        let pf = fee::get_protocol_fee_amount(a, share).unwrap();
        assert!(pf <= a / 4 && pf <= a);
        assert_eq!(fee::get_protocol_fee_amount(a, 2_501 + (r.next() as u128)), Err(Error::ProtocolShareTooLarge));
    }
}
