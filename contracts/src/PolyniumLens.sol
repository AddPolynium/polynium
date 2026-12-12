// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ILBFactory} from "./interfaces/ILBFactory.sol";
import {ILBPair} from "./interfaces/ILBPair.sol";
import {PairParameterHelper} from "./libraries/PairParameterHelper.sol";
import {Hooks} from "./libraries/Hooks.sol";

/**
 * @title PolyniumLens
 * @notice Read-only views over Polynium's Liquidity Book v2.2 factory, so a page can load a pool, its bins and a
 * user's positions in one eth_call each. It holds no funds, has no owner and changes nothing.
 * @dev Every range is passed by the caller and capped (MAX_PAIRS pairs, MAX_BINS bins per call) so a call stays
 * gas-bounded. Fees use LB's units: 1e18 = 100%. Prices are LB's 128.128 fixed-point price of raw token Y per raw
 * token X (divide by 2^128, then scale by 10^(decimalsX - decimalsY) for a human price).
 */
contract PolyniumLens {
    using PairParameterHelper for bytes32;

    /// @notice Most pairs one getPairs call returns.
    uint256 public constant MAX_PAIRS = 100;
    /// @notice Most bin ids one bin call reads (an inclusive range of MAX_BINS ids, or MAX_BINS non-empty bins).
    uint256 public constant MAX_BINS = 1001;
    /// @dev Gas allowed for each token metadata call, so a token with a broken symbol() cannot sink a page load.
    uint256 private constant _META_GAS = 60_000;
    uint24 private constant _MAX_ID = type(uint24).max;

    ILBFactory public immutable factory;

    struct Token {
        address token;
        uint8 decimals;
        string symbol;
    }

    struct Fees {
        uint16 baseFactor;
        uint16 filterPeriod;
        uint16 decayPeriod;
        uint16 reductionFactor;
        uint24 variableFeeControl;
        uint16 protocolShare; // basis points of each swap fee kept by the protocol
        uint24 maxVolatilityAccumulator;
        uint24 volatilityAccumulator; // as stored after the last swap
        uint24 volatilityReference;
        uint24 idReference;
        uint40 timeOfLastUpdate;
        uint256 baseFee; // 1e18 = 100%
        uint256 variableFee; // what a swap inside the active bin would pay now, after decay (1e18 = 100%)
        uint256 totalFee; // baseFee + variableFee
    }

    struct Pair {
        address pair;
        Token tokenX;
        Token tokenY; // the quote asset
        uint16 binStep;
        uint24 activeId;
        uint256 activePrice128; // 128.128 price of the active bin
        uint128 reserveX; // LP reserves (protocol fees excluded)
        uint128 reserveY;
        uint128 protocolFeeX; // protocol fees not yet collected
        uint128 protocolFeeY;
        Fees fees;
        address hooks;
        bool createdByOwner;
        bool ignoredForRouting;
    }

    struct Bin {
        uint24 id;
        uint128 reserveX;
        uint128 reserveY;
        uint256 totalSupply; // PLYB shares of this bin
    }

    struct UserBin {
        uint24 id;
        uint256 balance; // the user's PLYB shares of this bin
        uint256 totalSupply;
        uint128 reserveX; // whole bin
        uint128 reserveY;
        uint256 amountX; // the user's part: reserve * balance / totalSupply, rounded down (what a burn returns)
        uint256 amountY;
    }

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
        uint256 baseFee; // 1e18 = 100%
        uint256 maxFee; // base fee + variable fee at the max volatility accumulator
    }

    struct RawPreset {
        uint256 baseFactor;
        uint256 filterPeriod;
        uint256 decayPeriod;
        uint256 reductionFactor;
        uint256 variableFeeControl;
        uint256 protocolShare;
        uint256 maxVolatilityAccumulator;
        bool isOpen;
    }

    error PolyniumLens__InvalidRange();
    error PolyniumLens__RangeTooLarge();
    error PolyniumLens__NotAPolyniumPair(address pair);

    constructor(ILBFactory factory_) {
        factory = factory_;
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Factory
    // ---------------------------------------------------------------------------------------------------------------

    /// @notice Number of pairs the factory has created.
    function getPairCount() external view returns (uint256) {
        return factory.getNumberOfLBPairs();
    }

    /**
     * @notice Pairs by creation index, `start` first, at most `count` (capped at MAX_PAIRS).
     * @return pairs The pairs (fewer than `count` at the end of the list)
     * @return total The factory's pair count, for paging
     */
    function getPairs(uint256 start, uint256 count) external view returns (Pair[] memory pairs, uint256 total) {
        total = factory.getNumberOfLBPairs();
        if (count > MAX_PAIRS) count = MAX_PAIRS;
        uint256 end = start >= total ? start : (start + count > total ? total : start + count);
        pairs = new Pair[](end - start);
        for (uint256 i = start; i < end; ++i) {
            pairs[i - start] = _pair(ILBPair(_pairAt(i)));
        }
    }

    /// @notice One pair. Reverts unless the factory created it.
    function getPair(address pair) public view returns (Pair memory) {
        return _pair(_checkedPair(pair));
    }

    /// @notice Every pair of two tokens (one per bin step), in either order.
    function getPairsOf(address tokenA, address tokenB) external view returns (Pair[] memory pairs) {
        ILBFactory.LBPairInformation[] memory infos = factory.getAllLBPairs(IERC20(tokenA), IERC20(tokenB));
        pairs = new Pair[](infos.length);
        for (uint256 i; i < infos.length; ++i) {
            pairs[i] = _pair(infos[i].LBPair);
        }
    }

    /// @notice The factory's presets (every bin step a pair can be created with) and their fees.
    function getPresets() external view returns (Preset[] memory presets) {
        uint256[] memory steps = factory.getAllBinSteps();
        presets = new Preset[](steps.length);
        for (uint256 i; i < steps.length; ++i) {
            presets[i] = _preset(steps[i]);
        }
    }

    /// @notice The quote assets a pair's token Y must be one of.
    function getQuoteAssets() external view returns (Token[] memory tokens) {
        uint256 n = factory.getNumberOfQuoteAssets();
        tokens = new Token[](n);
        for (uint256 i; i < n; ++i) {
            tokens[i] = _token(address(factory.getQuoteAssetAtIndex(i)));
        }
    }

    /// @notice Decimals and symbol of each token (a token whose calls fail reads as 0 decimals and an empty symbol).
    function getTokens(address[] calldata tokens) external view returns (Token[] memory out) {
        out = new Token[](tokens.length);
        for (uint256 i; i < tokens.length; ++i) {
            out[i] = _token(tokens[i]);
        }
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Bins
    // ---------------------------------------------------------------------------------------------------------------

    /// @notice Reserves and share supply of every bin from `fromId` to `toId` inclusive (empty bins included).
    function getBins(address pair, uint24 fromId, uint24 toId) public view returns (Bin[] memory bins) {
        _checkRange(fromId, toId);
        ILBPair p = _checkedPair(pair);
        bins = new Bin[](uint256(toId) - fromId + 1);
        for (uint256 i; i < bins.length; ++i) {
            bins[i] = _bin(p, uint24(fromId + i));
        }
    }

    /// @notice getBins for `left` bins below and `right` bins above the active bin (clamped to the id space).
    function getBinsAround(address pair, uint24 left, uint24 right)
        external
        view
        returns (uint24 activeId, Bin[] memory bins)
    {
        activeId = _checkedPair(pair).getActiveId();
        (uint24 fromId, uint24 toId) = _around(activeId, left, right);
        bins = getBins(pair, fromId, toId);
    }

    /**
     * @notice Only the bins holding liquidity between `fromId` and `toId` inclusive, lowest id first, at most
     * `maxCount` (capped at MAX_BINS). Walks the pair's bin tree, so empty stretches cost nothing.
     */
    function getNonEmptyBins(address pair, uint24 fromId, uint24 toId, uint256 maxCount)
        external
        view
        returns (Bin[] memory bins)
    {
        if (toId < fromId) revert PolyniumLens__InvalidRange();
        ILBPair p = _checkedPair(pair);
        if (maxCount > MAX_BINS) maxCount = MAX_BINS;
        bins = new Bin[](maxCount);
        uint256 n;
        if (maxCount != 0 && !_isEmpty(p, fromId)) bins[n++] = _bin(p, fromId);
        uint24 id = fromId;
        while (n < maxCount && id < toId) {
            // the first non-empty id strictly above `id`, or 0 when there is none (LB's TreeMath.findFirstLeft)
            id = p.getNextNonEmptyBin(false, id);
            if (id == 0 || id > toId) break;
            bins[n++] = _bin(p, id);
        }
        assembly ("memory-safe") {
            mstore(bins, n)
        }
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Users
    // ---------------------------------------------------------------------------------------------------------------

    /// @notice The bins from `fromId` to `toId` inclusive where `user` holds shares (zero balances left out).
    function getUserBins(address pair, address user, uint24 fromId, uint24 toId)
        public
        view
        returns (UserBin[] memory bins)
    {
        _checkRange(fromId, toId);
        ILBPair p = _checkedPair(pair);
        uint256 len = uint256(toId) - fromId + 1;
        bins = new UserBin[](len);
        uint256 n;
        for (uint256 i; i < len; ++i) {
            uint24 id = uint24(fromId + i);
            uint256 balance = p.balanceOf(user, id);
            if (balance == 0) continue;
            bins[n++] = _userBin(p, id, balance);
        }
        assembly ("memory-safe") {
            mstore(bins, n)
        }
    }

    /// @notice getUserBins for `left` bins below and `right` bins above the active bin (clamped to the id space).
    function getUserBinsAround(address pair, address user, uint24 left, uint24 right)
        external
        view
        returns (uint24 activeId, UserBin[] memory bins)
    {
        activeId = _checkedPair(pair).getActiveId();
        (uint24 fromId, uint24 toId) = _around(activeId, left, right);
        bins = getUserBins(pair, user, fromId, toId);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------------------------------------------------

    function _pairAt(uint256 i) private view returns (address) {
        // ILBFactory declares getLBPairAtIndex without `view`; LBFactory implements it as a view.
        (bool ok, bytes memory data) =
            address(factory).staticcall(abi.encodeWithSelector(ILBFactory.getLBPairAtIndex.selector, i));
        require(ok && data.length >= 32, "PolyniumLens: pair index");
        return abi.decode(data, (address));
    }

    function _checkedPair(address pair) private view returns (ILBPair p) {
        p = ILBPair(pair);
        (bool okX, bytes memory x) = pair.staticcall(abi.encodeWithSelector(ILBPair.getTokenX.selector));
        (bool okY, bytes memory y) = pair.staticcall(abi.encodeWithSelector(ILBPair.getTokenY.selector));
        (bool okS, bytes memory s) = pair.staticcall(abi.encodeWithSelector(ILBPair.getBinStep.selector));
        if (!okX || !okY || !okS || x.length != 32 || y.length != 32 || s.length != 32) {
            revert PolyniumLens__NotAPolyniumPair(pair);
        }
        uint256 binStep = abi.decode(s, (uint256));
        if (binStep > type(uint16).max) revert PolyniumLens__NotAPolyniumPair(pair);
        ILBFactory.LBPairInformation memory info =
            factory.getLBPairInformation(IERC20(abi.decode(x, (address))), IERC20(abi.decode(y, (address))), binStep);
        if (address(info.LBPair) != pair) revert PolyniumLens__NotAPolyniumPair(pair);
    }

    function _pair(ILBPair p) private view returns (Pair memory out) {
        out.pair = address(p);
        address x = address(p.getTokenX());
        address y = address(p.getTokenY());
        out.tokenX = _token(x);
        out.tokenY = _token(y);
        out.binStep = p.getBinStep();
        out.activeId = p.getActiveId();
        out.activePrice128 = p.getPriceFromId(out.activeId);
        (out.reserveX, out.reserveY) = p.getReserves();
        (out.protocolFeeX, out.protocolFeeY) = p.getProtocolFees();
        out.fees = _fees(p, out.binStep, out.activeId);
        out.hooks = Hooks.getHooks(p.getLBHooksParameters());
        ILBFactory.LBPairInformation memory info =
            factory.getLBPairInformation(IERC20(x), IERC20(y), out.binStep);
        out.createdByOwner = info.createdByOwner;
        out.ignoredForRouting = info.ignoredForRouting;
    }

    function _fees(ILBPair p, uint16 binStep, uint24 activeId) private view returns (Fees memory f) {
        (
            f.baseFactor,
            f.filterPeriod,
            f.decayPeriod,
            f.reductionFactor,
            f.variableFeeControl,
            f.protocolShare,
            f.maxVolatilityAccumulator
        ) = p.getStaticFeeParameters();
        (f.volatilityAccumulator, f.volatilityReference, f.idReference, f.timeOfLastUpdate) =
            p.getVariableFeeParameters();

        // Rebuild the pair's packed parameters with LB's own helper, then age them to now exactly as the next swap
        // would (PairParameterHelper.updateVolatilityParameters) before reading the fee.
        bytes32 params = bytes32(0).setStaticFeeParameters(
            f.baseFactor,
            f.filterPeriod,
            f.decayPeriod,
            f.reductionFactor,
            f.variableFeeControl,
            f.protocolShare,
            f.maxVolatilityAccumulator
        );
        params = params.setActiveId(f.idReference).updateIdReference().setActiveId(activeId);
        params = params.setVolatilityReference(f.volatilityReference).setVolatilityAccumulator(f.volatilityAccumulator);
        params = params.updateTimeOfLastUpdate(f.timeOfLastUpdate);
        if (block.timestamp >= f.timeOfLastUpdate) {
            params = params.updateVolatilityParameters(activeId, block.timestamp);
        }
        f.baseFee = params.getBaseFee(binStep);
        f.variableFee = params.getVariableFee(binStep);
        f.totalFee = f.baseFee + f.variableFee;
    }

    function _preset(uint256 binStep) private view returns (Preset memory out) {
        // decoded as one static struct (same ABI layout as getPreset's eight return values) to stay off the stack
        (bool ok, bytes memory data) =
            address(factory).staticcall(abi.encodeWithSelector(ILBFactory.getPreset.selector, binStep));
        require(ok && data.length >= 256, "PolyniumLens: preset");
        RawPreset memory r = abi.decode(data, (RawPreset));
        out.binStep = uint16(binStep);
        out.baseFactor = uint16(r.baseFactor);
        out.filterPeriod = uint16(r.filterPeriod);
        out.decayPeriod = uint16(r.decayPeriod);
        out.reductionFactor = uint16(r.reductionFactor);
        out.variableFeeControl = uint24(r.variableFeeControl);
        out.protocolShare = uint16(r.protocolShare);
        out.maxVolatilityAccumulator = uint24(r.maxVolatilityAccumulator);
        out.isOpen = r.isOpen;
        (out.baseFee, out.maxFee) = _presetFees(out);
    }

    function _presetFees(Preset memory p) private pure returns (uint256 baseFee, uint256 maxFee) {
        bytes32 params = bytes32(0).setStaticFeeParameters(
            p.baseFactor,
            p.filterPeriod,
            p.decayPeriod,
            p.reductionFactor,
            p.variableFeeControl,
            p.protocolShare,
            p.maxVolatilityAccumulator
        ).setVolatilityAccumulator(p.maxVolatilityAccumulator);
        baseFee = params.getBaseFee(p.binStep);
        maxFee = baseFee + params.getVariableFee(p.binStep);
    }

    function _bin(ILBPair p, uint24 id) private view returns (Bin memory b) {
        b.id = id;
        (b.reserveX, b.reserveY) = p.getBin(id);
        b.totalSupply = p.totalSupply(id);
    }

    function _userBin(ILBPair p, uint24 id, uint256 balance) private view returns (UserBin memory b) {
        b.id = id;
        b.balance = balance;
        b.totalSupply = p.totalSupply(id);
        (b.reserveX, b.reserveY) = p.getBin(id);
        if (b.totalSupply != 0) {
            b.amountX = uint256(b.reserveX) * balance / b.totalSupply;
            b.amountY = uint256(b.reserveY) * balance / b.totalSupply;
        }
    }

    function _isEmpty(ILBPair p, uint24 id) private view returns (bool) {
        (uint128 x, uint128 y) = p.getBin(id);
        return x == 0 && y == 0;
    }

    function _token(address token) private view returns (Token memory t) {
        t.token = token;
        (bool ok, bytes memory data) = token.staticcall{gas: _META_GAS}(abi.encodeWithSignature("decimals()"));
        if (ok && data.length >= 32) {
            uint256 d = abi.decode(data, (uint256));
            if (d <= type(uint8).max) t.decimals = uint8(d);
        }
        (ok, data) = token.staticcall{gas: _META_GAS}(abi.encodeWithSignature("symbol()"));
        if (ok) t.symbol = _decodeString(data);
    }

    /// @dev Decodes an ABI string, or a bytes32 symbol (some older tokens), or returns "".
    function _decodeString(bytes memory data) private pure returns (string memory) {
        if (data.length == 32) {
            uint256 len;
            while (len < 32 && data[len] != 0) ++len;
            bytes memory s = new bytes(len);
            for (uint256 i; i < len; ++i) {
                s[i] = data[i];
            }
            return string(s);
        }
        if (data.length >= 64) {
            uint256 offset;
            uint256 len;
            assembly ("memory-safe") {
                offset := mload(add(data, 32))
                len := mload(add(data, add(32, offset)))
            }
            if (offset == 32 && len <= 64 && data.length >= 64 + len) return abi.decode(data, (string));
        }
        return "";
    }

    function _checkRange(uint24 fromId, uint24 toId) private pure {
        if (toId < fromId) revert PolyniumLens__InvalidRange();
        if (uint256(toId) - fromId + 1 > MAX_BINS) revert PolyniumLens__RangeTooLarge();
    }

    function _around(uint24 activeId, uint24 left, uint24 right) private pure returns (uint24 fromId, uint24 toId) {
        fromId = left > activeId ? 0 : activeId - left;
        toId = uint256(activeId) + right > _MAX_ID ? _MAX_ID : activeId + right;
    }
}
