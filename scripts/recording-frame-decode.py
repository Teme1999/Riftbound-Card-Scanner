"""Emit selected camera crops to the local frame benchmark over stdout."""

import base64
import hashlib
import json
import math
import sys

import cv2


def decode(path, samples):
    # Recorder WebMs may have no seek index, duration or usable FPS. Decode in
    # order and pick the first frame at/after each requested *media* timestamp.
    video = cv2.VideoCapture(path)
    if not video.isOpened():
        raise ValueError("Cannot open the selected recording.")
    try:
        frame_id, media_ms = 0, -1
        for sample in samples:
            while media_ms < sample["ms"]:
                if not video.grab():
                    raise ValueError(f"No recorded frame for {sample['ms']} ms.")
                frame_id += 1
                stamp = video.get(cv2.CAP_PROP_POS_MSEC)
                if not math.isfinite(stamp) or stamp < media_ms or stamp < 0:
                    raise ValueError("A monotonic media clock is required.")
                media_ms = round(stamp, 3)
            ok, image = video.retrieve()
            if not ok:
                raise ValueError(f"Cannot decode frame {frame_id}.")
            region = sample["region"]
            x, y, w, h = (region[k] for k in ("x", "y", "width", "height"))
            if (min(x, y) < 0 or min(w, h) <= 0 or
                    image.shape[:2] != (region["sourceHeight"], region["sourceWidth"]) or
                    y + h > image.shape[0] or x + w > image.shape[1]):
                raise ValueError("The journal region does not fit this recording.")
            crop = image[y:y+h, x:x+w]
            ok, png = cv2.imencode(".png", crop, [cv2.IMWRITE_PNG_COMPRESSION, 1])
            if not ok:
                raise ValueError(f"Cannot encode frame {frame_id}.")
            print(json.dumps({
                "frameId": frame_id, "mediaMs": media_ms,
                "pixels": hashlib.sha256(crop.tobytes()).hexdigest()[:16],
                "png": base64.b64encode(png).decode("ascii"),
            }), flush=True)
    finally:
        video.release()


if __name__ == "__main__":
    decode(sys.argv[1], json.load(sys.stdin))
