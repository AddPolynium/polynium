//! Every way a ported function can fail, one variant per Solidity revert.

/// A Solidity revert, mapped one to one. `selector()` gives the 4-byte custom error selector
/// (or `panic:<code>` for Solidity's built-in `Panic(uint256)`), which is what the differential
/// vectors record.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// `Uint128x128Math__LogUnderflow()`
    LogUnderflow,
    /// `Uint128x128Math__PowUnderflow(uint256,int256)`
    PowUnderflow,
    /// `Uint256x256Math__MulShiftOverflow()`
    MulShiftOverflow,
    /// `Uint256x256Math__MulDivOverflow()`
    MulDivOverflow,
    /// `FeeHelper__FeeTooLarge()`
    FeeTooLarge,
    /// `FeeHelper__ProtocolShareTooLarge()`
    ProtocolShareTooLarge,
    /// `SafeCast__Exceeds24Bits()`
    Exceeds24Bits,
    /// `SafeCast__Exceeds128Bits()`
    Exceeds128Bits,
    /// `BinHelper__LiquidityOverflow()`
    LiquidityOverflow,
    /// `BinHelper__MaxLiquidityPerBinExceeded()`
    MaxLiquidityPerBinExceeded,
    /// `PackedUint128Math__AddOverflow()`
    AddOverflow,
    /// `PackedUint128Math__SubUnderflow()`
    SubUnderflow,
    /// Solidity checked arithmetic overflow: `Panic(0x11)`
    PanicOverflow,
    /// Solidity division or modulo by zero: `Panic(0x12)`
    PanicDivisionByZero,
}

impl Error {
    /// The revert identifier as the vectors record it.
    pub const fn selector(self) -> &'static str {
        match self {
            Error::LogUnderflow => "0x24b28d9e",
            Error::PowUnderflow => "0x3b74b31a",
            Error::MulShiftOverflow => "0x8e471a89",
            Error::MulDivOverflow => "0x13eae715",
            Error::FeeTooLarge => "0x8630bc6b",
            Error::ProtocolShareTooLarge => "0xf3970f5a",
            Error::Exceeds24Bits => "0x9b636415",
            Error::Exceeds128Bits => "0xbd176cf4",
            Error::LiquidityOverflow => "0x63f1e01f",
            Error::MaxLiquidityPerBinExceeded => "0xa2d76527",
            Error::AddOverflow => "0x16692de9",
            Error::SubUnderflow => "0xe599af55",
            Error::PanicOverflow => "panic:17",
            Error::PanicDivisionByZero => "panic:18",
        }
    }
}
