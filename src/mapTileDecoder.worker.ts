// Decodes map tiles for mapTiles.ts. A worker, as Safari decodes createImageBitmap's input on the thread that calls it
self.onmessage = async ({ data }: MessageEvent<{ id: number; file: Blob }>) => {
	try {
		const bitmap = await createImageBitmap(data.file);
		self.postMessage({ id: data.id, bitmap }, { transfer: [bitmap] });
	} catch {
		self.postMessage({ id: data.id });
	}
};
