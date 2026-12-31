/**
 * Pure helpers for recursive terminal split trees (CONTRACT_PHASE3.md).
 *
 * A terminal tab owns a `TerminalSplitNode` tree of leaves (panes) and binary
 * split nodes. Ratios are clamped to 0.2..0.8 in the UI. Layout helpers derive
 * flat percentage rectangles so panes can be rendered as a stable keyed list
 * (keeping each xterm.js session alive when a pane is split).
 */
import type { SplitDirection, TerminalSplitNode } from "./ipc";

export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;
export const MAX_PANES_PER_TAB = 4;

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function createLeaf(paneId: string, hostId: string): TerminalSplitNode {
  return { type: "leaf", paneId, hostId };
}

export interface PaneLeaf {
  paneId: string;
  hostId: string;
}

export function collectLeaves(node: TerminalSplitNode | null | undefined): PaneLeaf[] {
  if (!node) return [];
  if (node.type === "split" && node.first && node.second) {
    return [...collectLeaves(node.first), ...collectLeaves(node.second)];
  }
  if (node.type === "leaf" && node.paneId) {
    return [{ paneId: node.paneId, hostId: node.hostId ?? "" }];
  }
  return [];
}

export function countLeaves(node: TerminalSplitNode | null | undefined): number {
  return collectLeaves(node).length;
}

export function findLeaf(
  node: TerminalSplitNode | null | undefined,
  paneId: string,
): PaneLeaf | null {
  const found = collectLeaves(node).find((leaf) => leaf.paneId === paneId);
  return found ?? null;
}

export function firstLeaf(node: TerminalSplitNode | null | undefined): PaneLeaf | null {
  return collectLeaves(node)[0] ?? null;
}

const SPLIT_NODE_NO_MATCH = Symbol("split-no-match");

type SplitResult = TerminalSplitNode | null | typeof SPLIT_NODE_NO_MATCH;

function splitLeafRec(
  node: TerminalSplitNode,
  targetPaneId: string,
  direction: SplitDirection,
  newLeaf: TerminalSplitNode,
  ratio: number,
): SplitResult {
  if (node.type === "leaf") {
    if (node.paneId !== targetPaneId) return SPLIT_NODE_NO_MATCH;
    return {
      type: "split",
      direction,
      ratio,
      first: { ...node },
      second: newLeaf,
    };
  }
  if (node.type === "split" && node.first && node.second) {
    const firstRes = splitLeafRec(node.first, targetPaneId, direction, newLeaf, ratio);
    if (firstRes !== SPLIT_NODE_NO_MATCH) {
      return { ...node, first: firstRes ?? node.first };
    }
    const secondRes = splitLeafRec(node.second, targetPaneId, direction, newLeaf, ratio);
    if (secondRes !== SPLIT_NODE_NO_MATCH) {
      return { ...node, second: secondRes ?? node.second };
    }
  }
  return SPLIT_NODE_NO_MATCH;
}

export function splitLeafNode(
  root: TerminalSplitNode,
  targetPaneId: string,
  direction: SplitDirection,
  newLeaf: TerminalSplitNode,
  ratio = 0.5,
): TerminalSplitNode | null {
  const result = splitLeafRec(root, targetPaneId, direction, newLeaf, clampSplitRatio(ratio));
  if (result === SPLIT_NODE_NO_MATCH || result === null) return null;
  return result;
}

const REMOVE_NO_MATCH = Symbol("remove-no-match");

type RemoveResult = TerminalSplitNode | null | typeof REMOVE_NO_MATCH;

function removeLeafRec(node: TerminalSplitNode, paneId: string): RemoveResult {
  if (node.type === "leaf") {
    return node.paneId === paneId ? null : REMOVE_NO_MATCH;
  }
  if (node.type === "split" && node.first && node.second) {
    const firstRes = removeLeafRec(node.first, paneId);
    const secondRes = removeLeafRec(node.second, paneId);
    if (firstRes === REMOVE_NO_MATCH && secondRes === REMOVE_NO_MATCH) return REMOVE_NO_MATCH;
    if (firstRes === null && secondRes === REMOVE_NO_MATCH) return null;
    if (firstRes === REMOVE_NO_MATCH && secondRes === null) return null;
    if (firstRes === null) return secondRes === REMOVE_NO_MATCH ? node.second : secondRes;
    if (secondRes === null) return firstRes === REMOVE_NO_MATCH ? node.first : firstRes;
    return {
      ...node,
      first: firstRes === REMOVE_NO_MATCH ? node.first : firstRes,
      second: secondRes === REMOVE_NO_MATCH ? node.second : secondRes,
    };
  }
  return REMOVE_NO_MATCH;
}

export function removeLeafNode(
  root: TerminalSplitNode,
  paneId: string,
): TerminalSplitNode | null {
  const result = removeLeafRec(root, paneId);
  if (result === REMOVE_NO_MATCH) return root;
  return result;
}

export function updateSplitRatio(
  root: TerminalSplitNode,
  path: number[],
  ratio: number,
): TerminalSplitNode {
  const clamped = clampSplitRatio(ratio);
  if (path.length === 0) {
    if (root.type !== "split") return root;
    return { ...root, ratio: clamped };
  }
  if (root.type !== "split" || !root.first || !root.second) return root;
  const [head, ...rest] = path;
  if (head === 0) {
    return { ...root, first: updateSplitRatio(root.first, rest, clamped) };
  }
  return { ...root, second: updateSplitRatio(root.second, rest, clamped) };
}

export interface PaneLayoutRect {
  paneId: string;
  hostId: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DividerLayoutRect {
  path: number[];
  direction: SplitDirection;
  ratio: number;
  /** Normalized bounds of the split region this divider belongs to. */
  regionLeft: number;
  regionTop: number;
  regionWidth: number;
  regionHeight: number;
}

export interface SplitLayout {
  panes: PaneLayoutRect[];
  dividers: DividerLayoutRect[];
}

/**
 * Flatten a split tree into normalized (0..1) pane rectangles and divider
 * descriptors. Horizontal splits place panes left/right; vertical splits place
 * them top/bottom.
 */
export function computeSplitLayout(root: TerminalSplitNode | null | undefined): SplitLayout {
  const panes: PaneLayoutRect[] = [];
  const dividers: DividerLayoutRect[] = [];

  const walk = (
    node: TerminalSplitNode,
    left: number,
    top: number,
    width: number,
    height: number,
    path: number[],
  ) => {
    if (node.type === "split" && node.first && node.second) {
      const direction: SplitDirection =
        node.direction === "vertical" ? "vertical" : "horizontal";
      const ratio = clampSplitRatio(node.ratio ?? 0.5);
      dividers.push({
        path,
        direction,
        ratio,
        regionLeft: left,
        regionTop: top,
        regionWidth: width,
        regionHeight: height,
      });
      if (direction === "horizontal") {
        walk(node.first, left, top, width * ratio, height, [...path, 0]);
        walk(node.second, left + width * ratio, top, width * (1 - ratio), height, [...path, 1]);
      } else {
        walk(node.first, left, top, width, height * ratio, [...path, 0]);
        walk(node.second, left, top + height * ratio, width, height * (1 - ratio), [...path, 1]);
      }
      return;
    }
    if (node.type === "leaf" && node.paneId) {
      panes.push({
        paneId: node.paneId,
        hostId: node.hostId ?? "",
        left,
        top,
        width,
        height,
      });
    }
  };

  if (root) walk(root, 0, 0, 1, 1, []);
  return { panes, dividers };
}
