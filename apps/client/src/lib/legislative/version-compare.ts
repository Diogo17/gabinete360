export interface DiffLine {
  type: "unchanged" | "added" | "removed";
  lineNumberOld?: number;
  lineNumberNew?: number;
  text: string;
}

export interface WordDiffToken {
  kind: "equal" | "removed" | "added";
  text: string;
}

function computeLcsOps<T>(a: T[], b: T[]): Array<{ op: "equal" | "removed" | "added"; aIdx?: number; bIdx?: number }> {
  const m = a.length;
  const n = b.length;
  // Protege textos extremamente extensos com fallback segmentado
  if (m * n > 250000) {
    const ops: Array<{ op: "equal" | "removed" | "added"; aIdx?: number; bIdx?: number }> = [];
    const minLen = Math.min(m, n);
    let prefix = 0;
    while (prefix < minLen && a[prefix] === b[prefix]) {
      ops.push({ op: "equal", aIdx: prefix, bIdx: prefix });
      prefix++;
    }
    let suffix = 0;
    while (suffix < minLen - prefix && a[m - 1 - suffix] === b[n - 1 - suffix]) {
      suffix++;
    }
    for (let i = prefix; i < m - suffix; i++) ops.push({ op: "removed", aIdx: i });
    for (let j = prefix; j < n - suffix; j++) ops.push({ op: "added", bIdx: j });
    for (let s = suffix; s > 0; s--) {
      ops.push({ op: "equal", aIdx: m - s, bIdx: n - s });
    }
    return ops;
  }

  const dp = new Int32Array((m + 1) * (n + 1));
  const width = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i * width + j] = dp[(i + 1) * width + (j + 1)]! + 1;
      } else {
        const down = dp[(i + 1) * width + j]!;
        const right = dp[i * width + (j + 1)]!;
        dp[i * width + j] = down >= right ? down : right;
      }
    }
  }

  const ops: Array<{ op: "equal" | "removed" | "added"; aIdx?: number; bIdx?: number }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ op: "equal", aIdx: i, bIdx: j });
      i++;
      j++;
    } else if ((dp[(i + 1) * width + j] ?? 0) >= (dp[i * width + (j + 1)] ?? 0)) {
      ops.push({ op: "removed", aIdx: i });
      i++;
    } else {
      ops.push({ op: "added", bIdx: j });
      j++;
    }
  }
  while (i < m) ops.push({ op: "removed", aIdx: i++ });
  while (j < n) ops.push({ op: "added", bIdx: j++ });
  return ops;
}

/**
 * Compara duas versões linha a linha via LCS preciso.
 */
export function compareDocumentVersions(oldText: string, newText: string): {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  hasChanges: boolean;
} {
  const oldLines = oldText.split(/\r?\n/);
  const newLines = newText.split(/\r?\n/);
  const ops = computeLcsOps(oldLines, newLines);

  const result: DiffLine[] = [];
  let addedCount = 0;
  let removedCount = 0;

  for (const step of ops) {
    if (step.op === "equal" && step.aIdx !== undefined && step.bIdx !== undefined) {
      result.push({
        type: "unchanged",
        lineNumberOld: step.aIdx + 1,
        lineNumberNew: step.bIdx + 1,
        text: oldLines[step.aIdx] ?? "",
      });
    } else if (step.op === "removed" && step.aIdx !== undefined) {
      result.push({
        type: "removed",
        lineNumberOld: step.aIdx + 1,
        text: oldLines[step.aIdx] ?? "",
      });
      removedCount++;
    } else if (step.op === "added" && step.bIdx !== undefined) {
      result.push({
        type: "added",
        lineNumberNew: step.bIdx + 1,
        text: newLines[step.bIdx] ?? "",
      });
      addedCount++;
    }
  }

  return {
    lines: result,
    addedCount,
    removedCount,
    hasChanges: addedCount > 0 || removedCount > 0,
  };
}

/**
 * Compara duas versões palavra por palavra (incluindo espaços e pontuação)
 * para exibição estilo consolidação legislativa (<del>removido</del> / <ins>adicionado</ins>).
 */
export function computeWordDiffTokens(oldText: string, newText: string): WordDiffToken[] {
  const tokenize = (txt: string) => txt.split(/(\s+)/).filter((t) => t.length > 0);
  const oldTokens = tokenize(oldText);
  const newTokens = tokenize(newText);
  const ops = computeLcsOps(oldTokens, newTokens);

  const merged: WordDiffToken[] = [];
  for (const step of ops) {
    const tokenText =
      step.op === "removed"
        ? oldTokens[step.aIdx!] ?? ""
        : newTokens[step.bIdx!] ?? "";
    const last = merged[merged.length - 1];
    if (last && last.kind === step.op) {
      last.text += tokenText;
    } else {
      merged.push({ kind: step.op, text: tokenText });
    }
  }
  return merged;
}
