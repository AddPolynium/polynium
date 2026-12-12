//! Port of `src/libraries/FeeHelper.sol`. Fees are 1e18-scaled (1e18 = 100%).

use crate::constants::{BASIS_POINT_MAX, MAX_FEE, MAX_PROTOCOL_SHARE, PRECISION, SQUARED_PRECISION};
use crate::error::Error;
use crate::u256::U256;

/// `FeeHelper._verifyFee`: reverts with `FeeTooLarge` when `fee > MAX_FEE` (10%).
pub const fn verify_fee(fee: u128) -> Result<(), Error> {
    if fee > MAX_FEE {
        return Err(Error::FeeTooLarge);
    }
    Ok(())
}

/// `FeeHelper.verifyProtocolShare`: reverts with `ProtocolShareTooLarge` when `share > 2_500`.
pub const fn verify_protocol_share(protocol_share: u128) -> Result<(), Error> {
    if protocol_share > MAX_PROTOCOL_SHARE {
        return Err(Error::ProtocolShareTooLarge);
    }
    Ok(())
}

/// `FeeHelper.getFeeAmountFrom(amountWithFees, totalFee)`: the fee inside an amount that already
/// includes it, rounded up: `(amountWithFees * totalFee + 1e18 - 1) / 1e18`.
pub const fn get_fee_amount_from(amount_with_fees: u128, total_fee: u128) -> Result<u128, Error> {
    if let Err(e) = verify_fee(total_fee) {
        return Err(e);
    }
    // unchecked { return uint128((uint256(amountWithFees) * totalFee + Constants.PRECISION - 1) / Constants.PRECISION); }
    let num = U256::from_u128(amount_with_fees)
        .wrapping_mul(U256::from_u128(total_fee))
        .wrapping_add(U256::from_u128(PRECISION))
        .wrapping_sub(U256::ONE);
    Ok(num.evm_div(U256::from_u128(PRECISION)).low_u128())
}

/// `FeeHelper.getFeeAmount(amount, totalFee)`: the fee to add on top of `amount`, rounded up:
/// `(amount * totalFee + (1e18 - totalFee) - 1) / (1e18 - totalFee)`.
pub const fn get_fee_amount(amount: u128, total_fee: u128) -> Result<u128, Error> {
    if let Err(e) = verify_fee(total_fee) {
        return Err(e);
    }
    // unchecked { uint256 denominator = Constants.PRECISION - totalFee; ... }
    let denominator = U256::from_u128(PRECISION).wrapping_sub(U256::from_u128(total_fee));
    let num = U256::from_u128(amount)
        .wrapping_mul(U256::from_u128(total_fee))
        .wrapping_add(denominator)
        .wrapping_sub(U256::ONE);
    Ok(num.evm_div(denominator).low_u128())
}

/// `FeeHelper.getCompositionFee(amountWithFees, totalFee)`, rounded down:
/// `amountWithFees * totalFee * (totalFee + 1e18) / 1e36`.
pub const fn get_composition_fee(amount_with_fees: u128, total_fee: u128) -> Result<u128, Error> {
    if let Err(e) = verify_fee(total_fee) {
        return Err(e);
    }
    let num = U256::from_u128(amount_with_fees)
        .wrapping_mul(U256::from_u128(total_fee))
        .wrapping_mul(U256::from_u128(total_fee).wrapping_add(U256::from_u128(PRECISION)));
    Ok(num.evm_div(U256::from_u128(SQUARED_PRECISION)).low_u128())
}

/// `FeeHelper.getProtocolFeeAmount(feeAmount, protocolShare)`, rounded down:
/// `feeAmount * protocolShare / 10_000`.
pub const fn get_protocol_fee_amount(fee_amount: u128, protocol_share: u128) -> Result<u128, Error> {
    if let Err(e) = verify_protocol_share(protocol_share) {
        return Err(e);
    }
    let num = U256::from_u128(fee_amount).wrapping_mul(U256::from_u128(protocol_share));
    Ok(num.evm_div(U256::from_u128(BASIS_POINT_MAX)).low_u128())
}
