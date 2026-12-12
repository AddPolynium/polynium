// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {LBFactory, ILBFactory} from "../src/LBFactory.sol";
import {LBPair} from "../src/LBPair.sol";
import {LBRouter, IJoeFactory, ILBLegacyFactory, ILBLegacyRouter, IWNATIVE} from "../src/LBRouter.sol";
import {LBQuoter} from "../src/LBQuoter.sol";
import {PolyniumLens} from "../src/PolyniumLens.sol";
import {PolyniumPresets} from "./PolyniumPresets.sol";

/// @title PolyniumDeploy
/// @notice The whole Polynium launch as one internal function, shared by script/Deploy.s.sol (broadcast) and the
///         fork tests (prank), so the tests run exactly the sequence the launch sends.
/// @dev 20 transactions from the owner: 5 contract creations (LBFactory, LBPair implementation, LBRouter, LBQuoter,
///      PolyniumLens), setLBPairImplementation, 2 addQuoteAsset, 12 setPreset. The owner keeps the factory
///      (no ownership transfer) and is its fee recipient.
library PolyniumDeploy {
    // Robinhood Chain (chain id 4663): WETH (the router's wrapped native) and USDG (Global Dollar, 6 decimals),
    // the two quote assets every Robinhood stock token trades against on the chain's Uniswap v3.
    uint256 internal constant CHAIN_ID = 4663;
    address internal constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;

    struct Deployment {
        LBFactory factory;
        LBPair pairImplementation;
        LBRouter router;
        LBQuoter quoter;
        PolyniumLens lens;
    }

    function quoteAssets() internal pure returns (address[2] memory) {
        return [WETH, USDG];
    }

    /// @dev Call between startBroadcast/stopBroadcast (or under a prank) as `owner`.
    function deploy(address owner) internal returns (Deployment memory d) {
        d.factory = new LBFactory(owner, owner, PolyniumPresets.FLASH_LOAN_FEE);
        d.pairImplementation = new LBPair(d.factory);
        d.router = new LBRouter(
            d.factory,
            IJoeFactory(address(0)),
            ILBLegacyFactory(address(0)),
            ILBLegacyRouter(address(0)),
            ILBFactory(address(0)),
            IWNATIVE(WETH)
        );
        d.quoter = new LBQuoter(
            address(0), address(0), address(0), address(d.factory), address(0), address(0), address(d.router)
        );
        d.lens = new PolyniumLens(d.factory);

        d.factory.setLBPairImplementation(address(d.pairImplementation));
        address[2] memory quotes = quoteAssets();
        for (uint256 i; i < quotes.length; ++i) {
            d.factory.addQuoteAsset(IERC20(quotes[i]));
        }
        for (uint256 i; i < PolyniumPresets.count(); ++i) {
            PolyniumPresets.Preset memory p = PolyniumPresets.get(i);
            d.factory.setPreset(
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
    }

    /// @dev Reads everything back and reverts on any difference from what deploy() should have produced.
    function check(Deployment memory d, address owner) internal view {
        LBFactory f = d.factory;
        require(f.owner() == owner, "owner");
        require(f.getFeeRecipient() == owner, "fee recipient");
        require(f.getFlashLoanFee() == PolyniumPresets.FLASH_LOAN_FEE, "flash loan fee");
        require(f.getLBPairImplementation() == address(d.pairImplementation), "pair implementation");
        require(address(d.pairImplementation.getFactory()) == address(f), "implementation factory");
        require(f.getNumberOfLBPairs() == 0, "pairs");

        address[2] memory quotes = quoteAssets();
        require(f.getNumberOfQuoteAssets() == quotes.length, "quote asset count");
        for (uint256 i; i < quotes.length; ++i) {
            require(address(f.getQuoteAssetAtIndex(i)) == quotes[i], "quote asset");
        }

        uint256[] memory steps = f.getAllBinSteps();
        require(steps.length == PolyniumPresets.count(), "preset count");
        require(f.getOpenBinSteps().length == PolyniumPresets.count(), "open presets");
        for (uint256 i; i < PolyniumPresets.count(); ++i) {
            PolyniumPresets.Preset memory p = PolyniumPresets.get(i);
            require(steps[i] == p.binStep, "preset order");
            (
                uint256 baseFactor,
                uint256 filterPeriod,
                uint256 decayPeriod,
                uint256 reductionFactor,
                uint256 variableFeeControl,
                uint256 protocolShare,
                uint256 maxVolatilityAccumulator,
                bool isOpen
            ) = f.getPreset(p.binStep);
            require(
                baseFactor == p.baseFactor && filterPeriod == p.filterPeriod && decayPeriod == p.decayPeriod
                    && reductionFactor == p.reductionFactor && variableFeeControl == p.variableFeeControl
                    && protocolShare == p.protocolShare && maxVolatilityAccumulator == p.maxVolatilityAccumulator
                    && isOpen,
                "preset values"
            );
        }

        require(address(d.router.getFactory()) == address(f), "router factory");
        require(address(d.router.getWNATIVE()) == WETH, "router wnative");
        require(address(d.router.getFactoryV2_1()) == address(0), "router v2.1 factory");
        require(address(d.router.getLegacyFactory()) == address(0), "router legacy factory");
        require(address(d.router.getV1Factory()) == address(0), "router v1 factory");
        require(d.quoter.getFactoryV2_2() == address(f), "quoter factory");
        require(d.quoter.getRouterV2_2() == address(d.router), "quoter router");
        require(d.quoter.getFactoryV1() == address(0) && d.quoter.getLegacyFactoryV2() == address(0), "quoter legacy");
        require(address(d.lens.factory()) == address(f), "lens factory");
    }
}
