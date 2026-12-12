// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title PolyniumPresets
/// @notice The bin-step ladder Polynium opens on its LBFactory, every preset open to anyone.
/// @dev Values are Liquidity Book v2.2's own mainnet presets, read from LB's v2.2 factory
///      0xb43120c4745967fa9b93E79C149E66B0f2D6Fe0c on Avalanche (bin steps 1, 2, 5, 10, 15, 20, 25, 50, 100, 200),
///      with two changes: the protocol share is 500 (5% of swap fees) everywhere, and every preset is open.
///      Bin steps 80 and 125 have no LB preset; they are interpolated linearly in bin step between the neighbouring LB
///      presets (80 between 50 and 100, 125 between 100 and 200): base factor, filter period and variable fee control
///      directly, and the max volatility accumulator through the volatility window it allows
///      (maxVolatilityAccumulator * binStep), so the max fee also lands between the neighbours' max fees.
///      Fee units: base fee = baseFactor * binStep * 1e10 (1e18 = 100%), so baseFactor 10_000 at bin step 10 = 0.10%.
library PolyniumPresets {
    uint16 internal constant PROTOCOL_SHARE = 500; // 5% of swap fees
    uint256 internal constant FLASH_LOAN_FEE = 5e12; // LB's default (0.0005%)

    struct Preset {
        uint16 binStep;
        uint16 baseFactor;
        uint16 filterPeriod;
        uint16 decayPeriod;
        uint16 reductionFactor;
        uint24 variableFeeControl;
        uint16 protocolShare;
        uint24 maxVolatilityAccumulator;
        bool isOpen;
    }

    function count() internal pure returns (uint256) {
        return 12;
    }

    function binSteps() internal pure returns (uint16[12] memory) {
        return [uint16(1), 2, 5, 10, 15, 20, 25, 50, 80, 100, 125, 200];
    }

    function get(uint256 i) internal pure returns (Preset memory p) {
        uint16 s = PROTOCOL_SHARE;
        if (i == 0) return Preset(1, 20_000, 10, 120, 5_000, 2_000_000, s, 100_000, true);
        if (i == 1) return Preset(2, 15_000, 10, 120, 5_000, 500_000, s, 250_000, true);
        if (i == 2) return Preset(5, 8_000, 30, 600, 5_000, 120_000, s, 300_000, true);
        if (i == 3) return Preset(10, 10_000, 30, 600, 5_000, 40_000, s, 350_000, true);
        if (i == 4) return Preset(15, 10_000, 30, 600, 5_000, 30_000, s, 350_000, true);
        if (i == 5) return Preset(20, 10_000, 30, 600, 5_000, 20_000, s, 350_000, true);
        if (i == 6) return Preset(25, 10_000, 30, 600, 5_000, 15_000, s, 350_000, true);
        if (i == 7) return Preset(50, 8_000, 120, 1_200, 5_000, 10_000, s, 250_000, true);
        // interpolated: 60% of the way from bin step 50 to bin step 100 (window 1.25e7 -> 1.5e7: 1.4e7 / 80)
        if (i == 8) return Preset(80, 8_000, 228, 1_200, 5_000, 8_500, s, 175_000, true);
        if (i == 9) return Preset(100, 8_000, 300, 1_200, 5_000, 7_500, s, 150_000, true);
        // interpolated: 25% of the way from bin step 100 to bin step 200 (window 1.5e7 -> 2e7: 1.625e7 / 125)
        if (i == 10) return Preset(125, 9_125, 345, 1_200, 5_000, 6_875, s, 130_000, true);
        if (i == 11) return Preset(200, 12_500, 480, 1_200, 5_000, 5_000, s, 100_000, true);
        revert("PolyniumPresets: index");
    }
}
