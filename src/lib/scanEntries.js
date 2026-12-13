// A metadata edit (e.g. quantity) is not confirmation of a photo's identity.
// Bind explicit confirmation to the selected printing, not its row position.
export function canUseDetection(detection) {
  const id = detection?.entry?.cardData?.id;
  if (!id) return false;
  if (detection.reviewedCardId === id) return true;
  const result = detection.recognitionResult;
  // Rows created manually and older reviewed rows have no recognition result.
  if (!result) return !detection.geometryConflict && detection.textVerification?.status !== 'conflict';
  return result.matched === true && result.cardData?.id === id;
}

export function getSelectedDetectionEntries(detections, selectedIndices) {
  return [...selectedIndices].map((index) => detections[index]).filter(canUseDetection).map((det) => det.entry);
}
