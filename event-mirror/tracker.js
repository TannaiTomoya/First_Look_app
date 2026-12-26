// Shared by a dedicated worker and an isolated fallback iframe. Only our
// static files are network-readable, including at graph shutdown.
(() => {
  const inWorker = typeof document === "undefined";
  const script = inWorker ? self.location.href : document.currentScript.src;
  const base = new URL("./", script);
  const root = new URL("../event-vision", base).href;
  const get = self.fetch.bind(self);
  self.fetch = (input, init) => {
    const req = new Request(input, init);
    if (req.method !== "GET" || ![base.href, root + "/"].some(url => req.url.startsWith(url))) {
      return Promise.reject(new Error("Only local model assets are allowed"));
    }
    return get(req, { redirect: "error" });
  };
  async function open() {
    const { FaceLandmarker, FilesetResolver } = await import(root + "/vision.js");
    const fileset = await FilesetResolver.forVisionTasks(root);
    const graph = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: base.href + "face_landmarker.task", delegate: "CPU" },
      runningMode: "VIDEO", numFaces: 2, minTrackingConfidence: 0.55,
      outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
    });
    return {
      close: () => graph.close(),
      detect(source, time) {
        const result = graph.detectForVideo(source, time);
        const count = result.faceLandmarks.length;
        const points = result.faceLandmarks[0];
        if (count !== 1 || points?.length !== 478) return { count };
        const scores = Object.fromEntries((result.faceBlendshapes[0]?.categories || []).map(c => [c.categoryName, c.score]));
        const matrix = result.facialTransformationMatrixes[0]?.data;
        return { count, face: { points, scores, matrix } };
      }
    };
  }
  if (!inWorker) { self.openMirrorGraph = open; return; }
  open().then(graph => {
    self.onmessage = ({data}) => {
      try {
        self.postMessage(graph.detect(data.frame, data.time));
      } catch {
        self.postMessage({error: true});
      } finally {
        data.frame.close();
      }
    };
    self.postMessage({ ready: true });
  }).catch(() => self.postMessage({ error: true }));
})();
