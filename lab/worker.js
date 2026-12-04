// Lab worker: runs batches of headless drops off the main thread.
// Message in:  { batch, jobs: [{ model, opts }] }   (opts as FC.sim.drop, plus
//              optional `schedule` for an optimized open-loop pilot, or
//              `pilotName` for a named pilot in FC.pilots; `float: true` runs a
//              zero-g spell with FC.sim.float instead of a drop)
// Message out: { batch, results: [record | null] }
importScripts(
  "../js/math3.js", "../js/physics.js", "../js/models/twoCylinder.js", "../js/models/modelA.js",
  "../js/models/modelB.js", "../js/models/modelC.js", "../js/models/modelD.js", "../js/sim.js", "../js/pilots.js"
);

onmessage = (e) => {
  const { batch, jobs } = e.data;
  const results = jobs.map(({ model, opts }) => {
    const M = FC.models.find((m) => m.id === model);
    const o = { ...opts };
    if (o.schedule) o.pilot = FC.pilots.fromSchedule(M, o.schedule);
    else if (o.pilotName) o.pilot = FC.pilots[o.pilotName](M);
    return o.float ? FC.sim.float(M, o) : FC.sim.drop(M, o); // float: a zero-g run instead of a drop
  });
  postMessage({ batch, results });
};
