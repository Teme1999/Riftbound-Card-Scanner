// Deliberately throws on quota/permission failures so installing an update can
// be stopped if the latest preferences could not be saved. Collection data
// is committed separately in libraryStorage before this step.
export function persistUserSnapshot(snapshot, storage = localStorage) {
  const serialized = Object.entries(snapshot).map(([key, value]) => [key, JSON.stringify(value)]);
  for (const [key, value] of serialized) storage.setItem(key, value);
}
