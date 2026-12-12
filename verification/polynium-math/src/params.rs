//! Port of the fee part of `src/libraries/PairParameterHelper.sol` (`getTotalFee` and what it reads).

use crate::error::Error;
use crate::safecast::safe128;
use crate::u256::U256;

pub const OFFSET_BASE_FACTOR: u32 = 0;
pub const OFFSET_VAR_FEE_CONTROL: u32 = 54;
pub const OFFSET_VOL_ACC: u32 = 112;

const fn decode(params: U256, offset: u32, mask: u64) -> u64 {
    params.shr(offset).bitand(U256::from_u64(mask)).0[0]
}

/// `getBaseFactor` = 16 bits at offset 0.
pub const fn get_base_factor(params: U256) -> u16 {
    decode(params, OFFSET_BASE_FACTOR, 0xffff) as u16
}

/// `getVariableFeeControl` = 24 bits at offset 54.
pub const fn get_variable_fee_control(params: U256) -> u32 {
    decode(params, OFFSET_VAR_FEE_CONTROL, 0xff_ffff) as u32
}

/// `getVolatilityAccumulator` = 20 bits at offset 112.
pub const fn get_volatility_accumulator(params: U256) -> u32 {
    decode(params, OFFSET_VOL_ACC, 0xf_ffff) as u32
}

/// `getBaseFee(params, binStep)` = `baseFactor * binStep * 1e10`.
pub const fn get_base_fee(params: U256, bin_step: u16) -> U256 {
    U256::from_u64(get_base_factor(params) as u64)
        .wrapping_mul(U256::from_u64(bin_step as u64))
        .wrapping_mul(U256::from_u64(10_000_000_000))
}

/// `getVariableFee(params, binStep)` = `((volAcc * binStep)^2 * variableFeeControl + 99) / 100`,
/// or 0 when `variableFeeControl == 0`.
pub const fn get_variable_fee(params: U256, bin_step: u16) -> U256 {
    let variable_fee_control = get_variable_fee_control(params);
    if variable_fee_control == 0 {
        return U256::ZERO;
    }
    let prod = U256::from_u64(get_volatility_accumulator(params) as u64).wrapping_mul(U256::from_u64(bin_step as u64));
    prod.wrapping_mul(prod)
        .wrapping_mul(U256::from_u64(variable_fee_control as u64))
        .wrapping_add(U256::from_u64(99))
        .evm_div(U256::from_u64(100))
}

/// `getTotalFee(params, binStep)` = `(getBaseFee + getVariableFee).safe128()`.
pub const fn get_total_fee(params: U256, bin_step: u16) -> Result<u128, Error> {
    safe128(get_base_fee(params, bin_step).wrapping_add(get_variable_fee(params, bin_step)))
}
