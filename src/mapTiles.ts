/// <reference lib="es2021.weakref" />
// Tiles of the map's background for OpenLayers: every file is fetched once per page and kept compressed, and is decoded
// off the main thread. An <img> is decoded when first drawn, and a flight to a new place decoded dozens of them in its
// frames, which stuttered.

const PREFETCH_LANES = 4;
// Waits before the second and the third attempt
const RETRY_DELAYS = [500, 2000];

type Decoded = { id: number; bitmap?: ImageBitmap };

export const createTileLoader = () => {
	const files = new Map<string, Promise<Blob>>();
	// Weak: a bitmap OpenLayers has dropped must stay collectable
	const bitmaps = new Map<WeakRef<ImageBitmap>, string>();
	let disposed = false;

	const fetchFile = (url: string, priority: RequestPriority) => {
		let file = files.get(url);
		if (!file) {
			file = fetch(url, { priority }).then(r => {
				if (!r.ok) throw new Error(`Map tile ${url}: ${r.status}`);
				return r.blob();
			});
			files.set(url, file);
			file.catch(() => files.delete(url));
		}
		return file;
	};

	let worker: Worker | null = null;
	let lastId = 0;
	const waiting = new Map<number, { file: Blob; resolve: (bitmap: ImageBitmap | Promise<ImageBitmap>) => void; reject: (e: Error) => void }>();
	try {
		worker = new Worker(new URL('./mapTileDecoder.worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = ({ data }: MessageEvent<Decoded>) => {
			const tile = waiting.get(data.id);
			waiting.delete(data.id);
			if (data.bitmap) tile?.resolve(data.bitmap);
			else tile?.reject(new Error('Map tile failed to decode'));
		};
		// The worker itself did not start: the map must still work, if less smoothly
		worker.onerror = () => {
			worker = null;
			for (const { file, resolve } of waiting.values()) resolve(createImageBitmap(file));
			waiting.clear();
		};
	} catch {
		worker = null;
	}

	const decode = (file: Blob) => worker
		? new Promise<ImageBitmap>((resolve, reject) => {
			const id = ++lastId;
			waiting.set(id, { file, resolve, reject });
			worker!.postMessage({ id, file });
		})
		: createImageBitmap(file);

	const load = async (url: string) => {
		for (let attempt = 0; ; attempt++) {
			try {
				const file = await fetchFile(url, 'auto');
				if (disposed) throw new Error('Map closed');
				const bitmap = await decode(file).catch(e => {
					// Not an image (an error page with status 200) or no longer readable: fetched anew
					files.delete(url);
					throw e;
				});
				if (disposed) {
					bitmap.close();
					throw new Error('Map closed');
				}
				bitmaps.set(new WeakRef(bitmap), url);
				return bitmap;
			} catch (e) {
				const delay = RETRY_DELAYS[attempt];
				if (disposed || delay === undefined) throw e;
				await new Promise(resolve => setTimeout(resolve, delay));
			}
		}
	};

	// A few at a time and at low priority: the visitor may be waiting for a layer or the search meanwhile
	const prefetch = (urls: string[]) => {
		const queue = urls.values();
		for (let i = 0; i < PREFETCH_LANES; i++) void (async () => {
			for (const url of queue) {
				if (disposed) return;
				await fetchFile(url, 'low').catch(() => {});
			}
		})();
	};

	// Frees the decoded tiles whose URL starts with the prefix. Call it once nothing draws them: a closed bitmap throws.
	// Garbage collection alone is not enough: OpenLayers' other layers keep their last frame, and it keeps the tiles
	const release = (prefix: string) => {
		for (const [ref, url] of bitmaps) {
			const bitmap = ref.deref();
			if (bitmap && !url.startsWith(prefix)) continue;
			bitmap?.close();
			bitmaps.delete(ref);
		}
	};

	const dispose = () => {
		disposed = true;
		worker?.terminate();
		waiting.clear();
		release('');
		files.clear();
	};

	return { load, prefetch, release, dispose };
};
