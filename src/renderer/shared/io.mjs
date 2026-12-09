// Bridges mediabunny's StreamTarget to the main-process file sink (export:write).
/** @returns {WritableStream} */
export function fileWritable(api, token) {
  return new WritableStream({
    write(chunk) {
      // Send only the bytes of this view (structured clone would copy the whole backing buffer).
      const d = chunk.data;
      const bytes = d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? d : d.slice();
      return api.exporter.write(token, bytes, chunk.position);
    },
  });
}
