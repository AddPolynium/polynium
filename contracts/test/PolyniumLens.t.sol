// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./helpers/TestHelper.sol";

import {PolyniumLens} from "src/PolyniumLens.sol";
import {PolyniumPresets} from "script/PolyniumPresets.sol";

/// @notice PolyniumLens on LB's own test setup (mock tokens, no network). The fork suite covers it on Robinhood Chain tokens.
contract PolyniumLensTest is TestHelper {
    PolyniumLens lens;
    LBPair pair;
    uint24 constant ACTIVE = ID_ONE;

    function setUp() public override {
        super.setUp();
        for (uint256 i; i < PolyniumPresets.count(); ++i) {
            PolyniumPresets.Preset memory p = PolyniumPresets.get(i);
            factory.setPreset(
                p.binStep,
                p.baseFactor,
                p.filterPeriod,
                p.decayPeriod,
                p.reductionFactor,
                p.variableFeeControl,
                p.protocolShare,
                p.maxVolatilityAccumulator,
                p.isOpen
            );
        }
        lens = new PolyniumLens(factory);
        pair = createLBPairFromStartIdAndBinStep(wnative, usdc, ACTIVE, 25);
        addLiquidity(DEV, ALICE, pair, ACTIVE, 1e18, 1e6, 10, 10);
    }

    function test_Presets() public view {
        // the lens returns the factory's order (insertion order); LB's TestHelper registered bin step 10 first here
        PolyniumLens.Preset[] memory presets = lens.getPresets();
        assertEq(presets.length, 12);
        uint256 lastMaxFee;
        for (uint256 i; i < PolyniumPresets.count(); ++i) {
            PolyniumPresets.Preset memory p = PolyniumPresets.get(i);
            PolyniumLens.Preset memory got;
            for (uint256 j; j < presets.length; ++j) {
                if (presets[j].binStep == p.binStep) got = presets[j];
            }
            assertEq(got.binStep, p.binStep, "preset listed");
            assertEq(got.baseFactor, p.baseFactor);
            assertEq(got.maxVolatilityAccumulator, p.maxVolatilityAccumulator);
            assertEq(got.protocolShare, 500);
            assertTrue(got.isOpen);
            assertEq(got.baseFee, uint256(p.baseFactor) * p.binStep * 1e10);
            assertLe(got.maxFee, Constants.MAX_FEE, "under LB's 10% fee cap");
            assertGt(got.maxFee, lastMaxFee, "max fee rises with the bin step");
            lastMaxFee = got.maxFee;
        }
    }

    function test_PairAndBins() public view {
        (PolyniumLens.Pair[] memory pairs, uint256 total) = lens.getPairs(0, 1000);
        assertEq(total, factory.getNumberOfLBPairs());
        PolyniumLens.Pair memory info = lens.getPair(address(pair));
        assertEq(info.tokenX.token, address(wnative));
        assertEq(info.tokenY.decimals, 6);
        assertEq(info.activeId, ACTIVE);
        assertEq(info.activePrice128, 1 << 128);
        assertEq(info.fees.baseFee, uint256(10_000) * 25 * 1e10);
        assertEq(pairs[pairs.length - 1].pair, address(pair));

        PolyniumLens.Bin[] memory bins = lens.getBins(address(pair), ACTIVE - 12, ACTIVE + 12);
        assertEq(bins.length, 25);
        assertEq(bins[0].reserveY, 0, "outside the deposit");
        assertGt(bins[3].reserveY, 0);
        assertEq(bins[12].id, ACTIVE);
        assertGt(bins[12].reserveX, 0);
        assertGt(bins[12].reserveY, 0);
        assertEq(lens.getNonEmptyBins(address(pair), 0, type(uint24).max, 1001).length, 19);
        assertEq(lens.getNonEmptyBins(address(pair), ACTIVE - 9, ACTIVE - 9, 10).length, 1);
        assertEq(lens.getNonEmptyBins(address(pair), ACTIVE, ACTIVE + 100, 0).length, 0);
    }

    function test_UserBins() public view {
        (uint24 active, PolyniumLens.UserBin[] memory mine) = lens.getUserBinsAround(address(pair), ALICE, 30, 30);
        assertEq(active, ACTIVE);
        assertEq(mine.length, 19);
        uint256 sumX;
        for (uint256 i; i < mine.length; ++i) {
            assertEq(mine[i].balance, pair.balanceOf(ALICE, mine[i].id));
            assertEq(mine[i].balance, mine[i].totalSupply, "sole LP");
            assertEq(mine[i].amountX, mine[i].reserveX);
            sumX += mine[i].amountX;
        }
        (uint128 rx,) = pair.getReserves();
        assertEq(sumX, rx);
        assertEq(lens.getUserBins(address(pair), BOB, ACTIVE - 20, ACTIVE + 20).length, 0);
    }

    function test_RangeChecks() public {
        vm.expectRevert(PolyniumLens.PolyniumLens__InvalidRange.selector);
        lens.getBins(address(pair), 10, 9);
        vm.expectRevert(PolyniumLens.PolyniumLens__RangeTooLarge.selector);
        lens.getBins(address(pair), 0, 1001);
        vm.expectRevert(abi.encodeWithSelector(PolyniumLens.PolyniumLens__NotAPolyniumPair.selector, address(usdc)));
        lens.getPair(address(usdc));
        vm.expectRevert(abi.encodeWithSelector(PolyniumLens.PolyniumLens__NotAPolyniumPair.selector, ALICE));
        lens.getBins(ALICE, 0, 1);
        (uint24 a, PolyniumLens.Bin[] memory edge) = lens.getBinsAround(address(pair), 0, 0);
        assertEq(a, ACTIVE);
        assertEq(edge.length, 1);
    }

    function test_TokensAndQuoteAssets() public view {
        address[] memory list = new address[](2);
        (list[0], list[1]) = (address(usdc), ALICE);
        PolyniumLens.Token[] memory t = lens.getTokens(list);
        assertEq(t[0].decimals, 6);
        assertEq(t[1].decimals, 0, "no code: zero decimals");
        assertEq(bytes(t[1].symbol).length, 0);
        assertEq(lens.getQuoteAssets().length, factory.getNumberOfQuoteAssets());
    }
}
