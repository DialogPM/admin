// The video of a notice, before it is sent: what the server will refuse is refused here, so that
// nobody uploads hundreds of megabytes to learn it.

/** Why a picked file cannot be attached; null when it can. Only its beginning is read. */
export async function videoProblem(file: Blob, maxBytes: number): Promise<"type" | "size" | null> {
  if (file.size > maxBytes) return "size";
  if (file.type !== "" && file.type !== "video/mp4") return "type";
  // As server-rs/src/operator.rs looks_like_mp4: the file begins with an `ftyp` box.
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return head.length === 16 && String.fromCharCode(...head.subarray(4, 8)) === "ftyp" ? null : "type";
}
