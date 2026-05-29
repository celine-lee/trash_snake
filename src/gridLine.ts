/** Parsed Manhattan grid line from a street name. */
export type GridLine = { kind: "ave" | "st"; num: number };

export function gridLineFromName(name: string): GridLine | null {
  const n = name.split(";")[0].trim();
  const ave = n.match(/(\d+)(?:st|nd|rd|th)?\s*(?:avenue|ave)\b/i);
  if (ave) return { kind: "ave", num: parseInt(ave[1]!, 10) };
  const st = n.match(/(?:east|west|north|south)\s+(\d+)(?:st|nd|rd|th)?\s*(?:street|st)\b/i);
  if (st) return { kind: "st", num: parseInt(st[1]!, 10) };
  const st2 = n.match(/^(\d+)(?:st|nd|rd|th)?\s*(?:street|st)\b/i);
  if (st2) return { kind: "st", num: parseInt(st2[1]!, 10) };
  return null;
}

export function sameGridLine(a: GridLine, b: GridLine): boolean {
  return a.kind === b.kind && a.num === b.num;
}

/** `addr:street` from OSM tags, e.g. "West 14th Street" → 14th street line. */
export function streetLineFromOsmTags(
  tags?: Record<string, string> | null
): GridLine | null {
  if (!tags) return null;
  const street = tags["addr:street"]?.trim();
  if (!street) return null;
  return gridLineFromName(street);
}

export function edgeMatchesGridLine(edgeName: string, line: GridLine): boolean {
  const onEdge = gridLineFromName(edgeName);
  return onEdge !== null && sameGridLine(onEdge, line);
}
