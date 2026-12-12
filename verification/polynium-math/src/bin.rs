//! Port of the pure amount math in `src/libraries/BinHelper.sol`, plus the
//! `PackedUint128Math` helpers it needs. A packed `bytes32` holds token X in bits [0, 128) and
//! token Y in bits [128, 256).

use crate::constants::{MAX_LIQUIDITY_PER_BIN, SCALE_OFFSET};
use crate::error::Error;
use crate::fee::{get_fee_amount, get_fee_amount_from};
use crate::params::get_total_fee;
use crate::price::get_price_from_id;
use crate::safecast::safe128;
use crate::u256::U256;
use crate::u256x256::{
    mul_div_round_down, mul_shift_round_down, mul_shift_round_up, shift_div_round_down, shift_div_round_up,
};

/// `PackedUint128Math.encode(x1, x2)`.
pub const fn encode(x1: u128, x2: u128) -> U256 {
    U256::from_halves(x2, x1)
}

/// `PackedUint128Math.decode(z)` = `(x1, x2)`.
pub const fn decode(z: U256) -> (u128, u128) {
    (z.low_u128(), z.high_u128())
}

/// `PackedUint128Math.decode(z, first)`.
pub const fn decode_one(z: U256, first: bool) -> u128 {
    if first {
        z.low_u128()
    } else {
        z.high_u128()
    }
}

/// `PackedUint128Math.add(x, y)`: reverts with `AddOverflow` if either half overflows.
pub const fn packed_add(x: U256, y: U256) -> Result<U256, Error> {
    let z = x.wrapping_add(y);
    if z.lt(x) || z.low_u128() < x.low_u128() {
        return Err(Error::AddOverflow);
    }
    Ok(z)
}

/// `PackedUint128Math.sub(x, y)`: reverts with `SubUnderflow` if either half underflows.
pub const fn packed_sub(x: U256, y: U256) -> Result<U256, Error> {
    let z = x.wrapping_sub(y);
    if z.gt(x) || z.low_u128() > x.low_u128() {
        return Err(Error::SubUnderflow);
    }
    Ok(z)
}

/// `BinHelper.getLiquidity(uint256 x, uint256 y, uint256 price)` = `price * x + (y << 128)`,
/// reverting with `LiquidityOverflow` when it does not fit in 256 bits (same checks as Solidity,
/// including the `y << 128` truncation for `y >= 2^128`).
pub const fn get_liquidity(x: U256, y: U256, price: U256) -> Result<U256, Error> {
    let mut liquidity = U256::ZERO;
    if !x.is_zero() {
        // unchecked { liquidity = price * x; if (liquidity / x != price) revert ...; }
        liquidity = price.wrapping_mul(x);
        if !matches!(liquidity.evm_div(x).cmp_const(price), core::cmp::Ordering::Equal) {
            return Err(Error::LiquidityOverflow);
        }
    }
    if !y.is_zero() {
        // unchecked { y <<= 128; liquidity += y; if (liquidity < y) revert ...; }
        let y = y.shl(SCALE_OFFSET as u32);
        liquidity = liquidity.wrapping_add(y);
        if liquidity.lt(y) {
            return Err(Error::LiquidityOverflow);
        }
    }
    Ok(liquidity)
}

/// `BinHelper.getAmountOutOfBin(binReserves, amountToBurn, totalSupply)`: each reserve times
/// `amountToBurn / totalSupply`, rounded down, packed.
pub const fn get_amount_out_of_bin(bin_reserves: U256, amount_to_burn: U256, total_supply: U256) -> Result<U256, Error> {
    let (bin_reserve_x, bin_reserve_y) = decode(bin_reserves);
    let mut amount_x_out: u128 = 0;
    let mut amount_y_out: u128 = 0;
    if bin_reserve_x > 0 {
        amount_x_out = match mul_div_round_down(amount_to_burn, U256::from_u128(bin_reserve_x), total_supply) {
            Ok(v) => match safe128(v) {
                Ok(v) => v,
                Err(e) => return Err(e),
            },
            Err(e) => return Err(e),
        };
    }
    if bin_reserve_y > 0 {
        amount_y_out = match mul_div_round_down(amount_to_burn, U256::from_u128(bin_reserve_y), total_supply) {
            Ok(v) => match safe128(v) {
                Ok(v) => v,
                Err(e) => return Err(e),
            },
            Err(e) => return Err(e),
        };
    }
    Ok(encode(amount_x_out, amount_y_out))
}

/// Output of [`get_amounts`]: packed `(amountsInWithFees, amountsOutOfBin, totalFees)`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SwapAmounts {
    pub amounts_in_with_fees: U256,
    pub amounts_out_of_bin: U256,
    pub total_fees: U256,
}

/// `BinHelper.getAmounts(binReserves, parameters, binStep, swapForY, activeId, amountsInLeft)`:
/// one swap step inside the active bin. Precondition: `active_id < 2^24`.
pub const fn get_amounts(
    bin_reserves: U256,
    parameters: U256,
    bin_step: u16,
    swap_for_y: bool,
    active_id: u32,
    amounts_in_left: U256,
) -> Result<SwapAmounts, Error> {
    let price = match get_price_from_id(active_id, bin_step) {
        Ok(p) => p,
        Err(e) => return Err(e),
    };

    let bin_reserve_out = decode_one(bin_reserves, !swap_for_y);

    let max_in_wide = if swap_for_y {
        shift_div_round_up(U256::from_u128(bin_reserve_out), SCALE_OFFSET, price)
    } else {
        mul_shift_round_up(U256::from_u128(bin_reserve_out), price, SCALE_OFFSET)
    };
    let mut max_amount_in = match max_in_wide {
        Ok(v) => match safe128(v) {
            Ok(v) => v,
            Err(e) => return Err(e),
        },
        Err(e) => return Err(e),
    };

    let total_fee = match get_total_fee(parameters, bin_step) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    let max_fee = match get_fee_amount(max_amount_in, total_fee) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };

    // checked uint128 `maxAmountIn += maxFee`
    max_amount_in = match max_amount_in.checked_add(max_fee) {
        Some(v) => v,
        None => return Err(Error::PanicOverflow),
    };

    let mut amount_in128 = decode_one(amounts_in_left, swap_for_y);
    let fee128: u128;
    let mut amount_out128: u128;

    if amount_in128 >= max_amount_in {
        fee128 = max_fee;
        amount_in128 = max_amount_in;
        amount_out128 = bin_reserve_out;
    } else {
        fee128 = match get_fee_amount_from(amount_in128, total_fee) {
            Ok(v) => v,
            Err(e) => return Err(e),
        };
        // checked uint128 subtraction
        let amount_in = match amount_in128.checked_sub(fee128) {
            Some(v) => v,
            None => return Err(Error::PanicOverflow),
        };
        let out_wide = if swap_for_y {
            mul_shift_round_down(U256::from_u128(amount_in), price, SCALE_OFFSET)
        } else {
            shift_div_round_down(U256::from_u128(amount_in), SCALE_OFFSET, price)
        };
        amount_out128 = match out_wide {
            Ok(v) => match safe128(v) {
                Ok(v) => v,
                Err(e) => return Err(e),
            },
            Err(e) => return Err(e),
        };
        if amount_out128 > bin_reserve_out {
            amount_out128 = bin_reserve_out;
        }
    }

    let out = if swap_for_y {
        SwapAmounts {
            amounts_in_with_fees: encode(amount_in128, 0),
            amounts_out_of_bin: encode(0, amount_out128),
            total_fees: encode(fee128, 0),
        }
    } else {
        SwapAmounts {
            amounts_in_with_fees: encode(0, amount_in128),
            amounts_out_of_bin: encode(amount_out128, 0),
            total_fees: encode(0, fee128),
        }
    };

    let after_in = match packed_add(bin_reserves, out.amounts_in_with_fees) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    let after = match packed_sub(after_in, out.amounts_out_of_bin) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    let (ax, ay) = decode(after);
    let liquidity = match get_liquidity(U256::from_u128(ax), U256::from_u128(ay), price) {
        Ok(v) => v,
        Err(e) => return Err(e),
    };
    if liquidity.gt(MAX_LIQUIDITY_PER_BIN) {
        return Err(Error::MaxLiquidityPerBinExceeded);
    }

    Ok(out)
}
