//! Exhaustive evaluation of P3, P4 and P6 (see ../PROPERTIES.md) over every bin step given and
//! every id in range. Evidence about this Rust code only; not a proof, and not about the contracts.
//!
//!   cargo run --release --example scan -- $(seq 1 200)
//!
//! P3: |id - 2^23| <= 800_000 / s           -> get_price_from_id is Ok and > 0
//! P4: |id - 2^23|, |id + 1 - 2^23| <= 780_000 / s -> price(id + 1) > price(id)
//! P6: |id - 2^23| <= 780_000 / s           -> get_id_from_price(get_price_from_id(id)) == id
use polynium_math::price::{get_id_from_price, get_price_from_id};
use polynium_math::U256;

fn main() {
    let steps: Vec<u16> = std::env::args().skip(1).map(|a| a.parse().unwrap()).collect();
    let c = 1i64 << 23;
    let mut failures = 0u64;
    let mut checked = 0u64;
    for s in steps {
        let wide = 800_000i64 / s as i64;
        let tight = 780_000i64 / s as i64;
        let (mut p3, mut p4, mut p6) = (0u64, 0u64, 0u64);
        let mut prev: Option<U256> = None;
        for off in -wide..=wide {
            let id = (c + off) as u32;
            checked += 1;
            let p = match get_price_from_id(id, s) {
                Ok(p) if !p.is_zero() => p,
                _ => {
                    p3 += 1;
                    prev = None;
                    continue;
                }
            };
            if off.abs() <= tight {
                if let Some(q) = prev {
                    if off - 1 >= -tight && p <= q {
                        p4 += 1;
                    }
                }
                if get_id_from_price(p, s) != Ok(id) {
                    p6 += 1;
                }
            }
            prev = Some(p);
        }
        if p3 + p4 + p6 > 0 {
            println!("s={s:>3} P3 fails={p3} P4 fails={p4} P6 fails={p6}");
        }
        failures += p3 + p4 + p6;
    }
    println!("ids checked: {checked}, failures: {failures}");
    if failures > 0 {
        std::process::exit(1);
    }
}
