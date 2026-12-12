// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console2} from "forge-std/Script.sol";

import {PolyniumDeploy} from "./PolyniumDeploy.sol";
import {PolyniumPresets} from "./PolyniumPresets.sol";

/// @notice Launches Polynium (LB v2.2 fork + PolyniumLens) on Robinhood Chain and records it in deployments/<DEPLOY_NAME>.json.
///         EXPECTED_DEPLOYER (optional) must match the signer. DEPLOY_NAME picks the record (default "robinhood").
///         Simulate first (forge script without --broadcast) and read the result back before trusting it.
contract Deploy is Script {
    string internal constant LB_SOURCE = "lfj-gg/joe-v2@067c6ccf5b8ff1526d03fa3e4c65ec45d01c1f73";

    function run() external returns (PolyniumDeploy.Deployment memory d) {
        require(block.chainid == PolyniumDeploy.CHAIN_ID, "not Robinhood Chain");
        address[2] memory quotes = PolyniumDeploy.quoteAssets();
        for (uint256 i; i < quotes.length; ++i) {
            require(quotes[i].code.length > 0, "quote asset has no code");
        }
        address expected = vm.envOr("EXPECTED_DEPLOYER", address(0));
        string memory name = vm.envOr("DEPLOY_NAME", string("robinhood"));

        vm.startBroadcast();
        (, address sender,) = vm.readCallers();
        if (expected != address(0)) require(sender == expected, "unexpected deployer");
        d = PolyniumDeploy.deploy(sender);
        vm.stopBroadcast();

        PolyniumDeploy.check(d, sender);
        _record(d, sender, name);

        console2.log("LBFactory          ", address(d.factory));
        console2.log("LBPair (impl)      ", address(d.pairImplementation));
        console2.log("LBRouter           ", address(d.router));
        console2.log("LBQuoter           ", address(d.quoter));
        console2.log("PolyniumLens       ", address(d.lens));
    }

    function _record(PolyniumDeploy.Deployment memory d, address sender, string memory name) internal {
        address[2] memory q = PolyniumDeploy.quoteAssets();
        address[] memory quotes = new address[](q.length);
        for (uint256 i; i < q.length; ++i) {
            quotes[i] = q[i];
        }
        uint16[12] memory s = PolyniumPresets.binSteps();
        uint256[] memory steps = new uint256[](s.length);
        for (uint256 i; i < s.length; ++i) {
            steps[i] = s[i];
        }

        string memory o = "deploy";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "simulationBlock", block.number);
        vm.serializeAddress(o, "deployer", sender);
        vm.serializeAddress(o, "owner", sender);
        vm.serializeAddress(o, "feeRecipient", sender);
        vm.serializeAddress(o, "factory", address(d.factory));
        vm.serializeAddress(o, "pairImplementation", address(d.pairImplementation));
        vm.serializeAddress(o, "router", address(d.router));
        vm.serializeAddress(o, "quoter", address(d.quoter));
        vm.serializeAddress(o, "lens", address(d.lens));
        vm.serializeAddress(o, "wnative", PolyniumDeploy.WETH);
        vm.serializeAddress(o, "quoteAssets", quotes);
        vm.serializeUint(o, "binSteps", steps);
        vm.serializeUint(o, "protocolShare", PolyniumPresets.PROTOCOL_SHARE);
        vm.serializeUint(o, "flashLoanFee", PolyniumPresets.FLASH_LOAN_FEE);
        string memory json = vm.serializeString(o, "lbSource", LB_SOURCE);
        vm.writeJson(json, string.concat("deployments/", name, ".json"));
    }
}
