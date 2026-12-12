//! Differential check: every line of `vectors/vectors.jsonl` holds the inputs and the output (or
//! the revert) of a real Solidity library call, recorded by
//! `contracts/script/verification/Vectors.s.sol`. The Rust port must reproduce each one bit for bit,
//! including which error a reverting call raises.

use polynium_math::{bin, fee, params, price, u128x128, u256x256, Error, I256, U256};
use std::collections::BTreeMap;

const VECTORS: &str = include_str!("../vectors/vectors.jsonl");

fn parse_u256(s: &str) -> U256 {
    let mut v = U256::ZERO;
    for c in s.bytes() {
        assert!(c.is_ascii_digit(), "bad digit in {s}");
        let (lo, hi) = v.full_mul(U256::from_u64(10));
        assert!(hi.is_zero(), "overflow parsing {s}");
        v = lo.checked_add(U256::from_u64((c - b'0') as u64)).expect("overflow");
    }
    v
}

fn parse_i256(s: &str) -> I256 {
    match s.strip_prefix('-') {
        Some(rest) => I256(parse_u256(rest)).wrapping_neg(),
        None => I256(parse_u256(s)),
    }
}

fn to_dec(v: U256) -> String {
    if v.is_zero() {
        return "0".into();
    }
    let mut digits = Vec::new();
    let mut x = v;
    while !x.is_zero() {
        let (q, r) = x.div_rem(U256::from_u64(10)).unwrap();
        digits.push(b'0' + r.0[0] as u8);
        x = q;
    }
    digits.reverse();
    String::from_utf8(digits).unwrap()
}

fn to_dec_i(v: I256) -> String {
    if v.is_negative() {
        format!("-{}", to_dec(v.unsigned_abs()))
    } else {
        to_dec(v.0)
    }
}

/// Pulls the string items of a `"key":[...]` array out of one vector line.
fn array(line: &str, key: &str) -> Option<Vec<String>> {
    let tag = format!("\"{key}\":[");
    let start = line.find(&tag)? + tag.len();
    let end = start + line[start..].find(']')?;
    Some(
        line[start..end]
            .split(',')
            .filter(|s| !s.is_empty())
            .map(|s| s.trim_matches('"').to_string())
            .collect(),
    )
}

fn field(line: &str, key: &str) -> Option<String> {
    let tag = format!("\"{key}\":\"");
    let start = line.find(&tag)? + tag.len();
    let end = start + line[start..].find('"')?;
    Some(line[start..end].to_string())
}

type Out = Result<Vec<String>, Error>;

fn u(v: &[String], i: usize) -> U256 {
    parse_u256(&v[i])
}

fn small<T: TryFrom<u128>>(v: &[String], i: usize) -> T
where
    <T as TryFrom<u128>>::Error: std::fmt::Debug,
{
    let x = parse_u256(&v[i]);
    assert!(x.fits_u128());
    T::try_from(x.low_u128()).expect("input out of type range")
}

fn one(r: Result<U256, Error>) -> Out {
    r.map(|v| vec![to_dec(v)])
}

fn run(f: &str, i: &[String]) -> Out {
    match f {
        "getBase" => Ok(vec![to_dec(price::get_base(small(i, 0)))]),
        "getExponent" => Ok(vec![price::get_exponent(small(i, 0)).to_string()]),
        "getPriceFromId" => one(price::get_price_from_id(small(i, 0), small(i, 1))),
        "getIdFromPrice" => price::get_id_from_price(u(i, 0), small(i, 1)).map(|v| vec![v.to_string()]),
        "log2" => u128x128::log2(u(i, 0)).map(|v| vec![to_dec_i(v)]),
        "pow" => one(u128x128::pow(u(i, 0), parse_i256(&i[1]))),
        "mulDivRoundDown" => one(u256x256::mul_div_round_down(u(i, 0), u(i, 1), u(i, 2))),
        "mulDivRoundUp" => one(u256x256::mul_div_round_up(u(i, 0), u(i, 1), u(i, 2))),
        "mulShiftRoundDown" => one(u256x256::mul_shift_round_down(u(i, 0), u(i, 1), small(i, 2))),
        "mulShiftRoundUp" => one(u256x256::mul_shift_round_up(u(i, 0), u(i, 1), small(i, 2))),
        "shiftDivRoundDown" => one(u256x256::shift_div_round_down(u(i, 0), small(i, 1), u(i, 2))),
        "shiftDivRoundUp" => one(u256x256::shift_div_round_up(u(i, 0), small(i, 1), u(i, 2))),
        "getFeeAmountFrom" => fee::get_fee_amount_from(small(i, 0), small(i, 1)).map(|v| vec![v.to_string()]),
        "getFeeAmount" => fee::get_fee_amount(small(i, 0), small(i, 1)).map(|v| vec![v.to_string()]),
        "getCompositionFee" => fee::get_composition_fee(small(i, 0), small(i, 1)).map(|v| vec![v.to_string()]),
        "getProtocolFeeAmount" => {
            fee::get_protocol_fee_amount(small(i, 0), small(i, 1)).map(|v| vec![v.to_string()])
        }
        "getTotalFee" => params::get_total_fee(u(i, 0), small(i, 1)).map(|v| vec![v.to_string()]),
        "getLiquidity" => one(bin::get_liquidity(u(i, 0), u(i, 1), u(i, 2))),
        "getAmountOutOfBin" => one(bin::get_amount_out_of_bin(u(i, 0), u(i, 1), u(i, 2))),
        "getAmounts" => bin::get_amounts(
            u(i, 0),
            u(i, 1),
            small(i, 2),
            small::<u8>(i, 3) == 1,
            small(i, 4),
            u(i, 5),
        )
        .map(|a| {
            vec![
                to_dec(a.amounts_in_with_fees),
                to_dec(a.amounts_out_of_bin),
                to_dec(a.total_fees),
            ]
        }),
        other => panic!("unknown function {other}"),
    }
}

#[test]
fn rust_reference_matches_solidity_vectors() {
    let mut per_fn: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    let mut failures = Vec::new();
    let mut total = 0usize;

    for (n, line) in VECTORS.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        total += 1;
        let f = field(line, "f").expect("missing f");
        let ins = array(line, "i").expect("missing i");
        let want: Result<Vec<String>, String> = match array(line, "o") {
            Some(o) => Ok(o),
            None => Err(field(line, "e").expect("missing o/e")),
        };
        let got = run(&f, &ins);
        let ok = match (&got, &want) {
            (Ok(g), Ok(w)) => g == w,
            (Err(e), Err(w)) => e.selector() == w,
            _ => false,
        };
        let entry = per_fn.entry(f.clone()).or_insert((0, 0));
        entry.0 += 1;
        if ok {
            entry.1 += 1;
        } else if failures.len() < 20 {
            failures.push(format!("line {}: {f}({ins:?}) want {want:?} got {got:?}", n + 1));
        }
    }

    println!("vectors: {total}");
    for (f, (all, ok)) in &per_fn {
        println!("  {f:<22} {ok:>5}/{all:<5}");
    }
    assert!(total >= 1000, "too few vectors: {total}");
    assert!(failures.is_empty(), "mismatches:\n{}", failures.join("\n"));
}
