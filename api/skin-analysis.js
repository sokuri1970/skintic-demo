const endpoint = 'https://www.ailabapi.com/api/portrait/analysis/skin-analysis-advanced';
const maxEncodedLength = 600000;
const skinTypes = ['Oily', 'Dry', 'Normal', 'Combination'];
const poreRegions = ['forehead', 'left_cheek', 'right_cheek', 'jaw'];
const wrinkleRegions = ['forehead_wrinkle', 'crows_feet', 'eye_finelines', 'glabella_wrinkle', 'nasolabial_fold'];
const detectionFields = ['acne', 'closed_comedones', 'skin_spot', 'mole'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const number = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const integer = (value, max) => Number.isInteger(value) && number(value, 0, max);

const photoErrors = {
  ERROR_NO_FACE_IN_FILE: 'No face was detected. Center one face in the photo.',
  ERROR_FACE_NOT_FACING_FORWARD: 'Face the camera directly.',
  ERROR_POOR_FACE_LIGHTING: 'Use bright, even lighting.',
  ERROR_BLURRY_FACE: 'Use a sharp photo and hold the camera steady.',
  ERROR_OBSTRUCTED_FACE: 'Keep your face unobstructed.',
  ERROR_INCOMPLETE_FACE: 'Keep your entire face in the frame.',
  ERROR_POOR_FACE_QUALITY: 'Use a clear, well-lit front-facing photo.',
  ERROR_FACE_SIZE_NOT_MEET_REQUIREMENTS: 'Move closer so your face fills more of the frame.',
  ERROR_SMALL_FACE_SIZE: 'Move closer so your face fills more of the frame.',
  ERROR_FACE_COUNT_INVALID: 'Use a photo with exactly one face.',
  ERROR_LOW_RESOLUTION: 'Use a higher-resolution photo.',
  ERROR_HIGH_RESOLUTION: 'Choose a smaller photo.',
  ERROR_QUALITY_SCORE_NOT_MEET_REQUIREMENTS: 'Use a clear, well-lit front-facing photo.',
  ERROR_INVALID_FILE: 'Choose a valid JPEG photo.',
  FILE_DECODING_FAILURE: 'The photo could not be decoded.'
};

function readJpegSize(image) {
  if (image.length < 4 || image[0] !== 255 || image[1] !== 216 ||
      image.at(-2) !== 255 || image.at(-1) !== 217) return null;
  let offset = 2;
  while (offset < image.length - 2 && image[offset++] === 255) {
    while (image[offset] === 255) offset++;
    const marker = image[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > image.length) break;
    const length = image.readUInt16BE(offset);
    if (length < 2 || offset + length > image.length - 2) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 11 &&
        length === 8 + 3 * image[offset + 7]) {
      return { height: image.readUInt16BE(offset + 3), width: image.readUInt16BE(offset + 5) };
    }
    offset += length;
  }
  return null;
}

function observation(entry, max) {
  if (!integer(entry?.value, max)) return null;
  return {
    value: entry.value,
    confidence: number(entry.confidence, 0, 1) ? entry.confidence : null
  };
}

function rectangle(entry) {
  if (!object(entry) || !['top', 'left', 'width', 'height'].every(field =>
    number(entry[field], 0, 4095)) ||
    entry.width === 0 || entry.height === 0) return null;
  return { top: entry.top, left: entry.left, width: entry.width, height: entry.height };
}

function normalizeAdvanced(result) {
  if (!object(result)) return null;
  const metrics = {};
  const type = result.skin_type;
  if (integer(type?.skin_type, 3)) {
    const name = skinTypes[type.skin_type];
    // The attachment does not specify how details link to the selected type.
    metrics.skinType = { value: name, confidence: null };
  }

  const pores = {};
  for (const region of poreRegions) {
    const reading = observation(result['pores_' + region], 1);
    if (reading) pores[region] = reading;
  }
  if (Object.keys(pores).length) metrics.pores = pores;

  const wrinkles = {};
  for (const region of wrinkleRegions) {
    const reading = observation(result[region], 1);
    if (reading) wrinkles[region] = reading;
  }
  if (Object.keys(wrinkles).length) metrics.wrinkles = wrinkles;

  const blackhead = observation(result.blackhead, 3);
  if (blackhead) metrics.blackhead = blackhead;

  for (const field of detectionFields) {
    const entry = result[field];
    if (!Array.isArray(entry?.rectangle)) continue;
    const valid = entry.rectangle.flatMap((value, index) => {
      const area = rectangle(value);
      if (!area) return [];
      const confidence = Array.isArray(entry.confidence) && entry.confidence.length === entry.rectangle.length
        ? entry.confidence[index] : null;
      return [{ ...area, confidence: number(confidence, 0, 1) ? confidence : null }];
    });
    if (!entry.rectangle.length || valid.length) metrics[field] = valid;
  }

  const { sensitivity_area: area, sensitivity_intensity: intensity } = result.sensitivity ?? {};
  if (number(area, 0, 1) || number(intensity, 0, 100)) {
    metrics.redness = { area: number(area, 0, 1) ? area : null, intensity: number(intensity, 0, 100) ? intensity : null };
  }

  if (integer(result.skin_age?.value, 99)) metrics.skinAge = result.skin_age.value;
  const darkCircle = observation(result.dark_circle, 3);
  if (darkCircle) metrics.darkCircle = darkCircle;
  if (!Object.keys(metrics).length) return null;
  const skinColor = observation(result.skin_color, 4);
  if (skinColor) metrics.skinColor = skinColor;
  // skintone_ita and skin_hue_ha are omitted until their shape and range are confirmed.
  return metrics;
}

function upstreamCode(payload) {
  const detail = payload?.error_detail;
  const isErrorCode = value => (typeof value === 'string' && value.trim() !== '') ||
    (Number.isFinite(value) && value !== 0);
  if (isErrorCode(detail?.code)) return detail.code;
  const legacyCode = [detail?.status, detail?.error_code, detail?.status_message, payload?.error_code]
    .find(value => typeof value === 'string' && (
      Object.hasOwn(photoErrors, value) || ['ERROR_NOT_ENOUGH_CREDITS', 'AI_SERVICE_FLOW_RESTRICTION',
        'AI_SERVICE_TIMEOUT', 'AI_SERVICE_UNAUTHORIZED'].includes(value)));
  return legacyCode ?? (isErrorCode(detail?.error_code) ? detail.error_code : undefined);
}

function upstreamFailure(status, payload) {
  const code = upstreamCode(payload);
  if (Object.hasOwn(photoErrors, code)) return [422, 'photo_quality', photoErrors[code]];
  if (code === 'ERROR_NOT_ENOUGH_CREDITS') return [503, 'credits', 'Photo analysis is unavailable because the service has run out of credits. You can use the skin quiz.'];
  if (code === 'AI_SERVICE_FLOW_RESTRICTION' || status === 429) return [503, 'rate_limit', 'Photo analysis is busy. You can use the skin quiz or try again later.'];
  if (code === 'AI_SERVICE_TIMEOUT' || status === 504) return [504, 'timeout', 'Photo analysis timed out. You can use the skin quiz or try again later.'];
  if (code === 'AI_SERVICE_UNAUTHORIZED' || status === 401 || status === 403) return [502, 'authorization', 'Photo analysis is unavailable. You can use the skin quiz.'];
  return [502, 'provider', 'The photo analysis service could not complete the request.'];
}

module.exports = async function handler(req, res) {
  const fail = (status, code, error) => res.status(status).json({ code, error });
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return fail(405, 'method', 'Use POST to submit a photo.');
  }
  const encoded = req.body?.image;
  if (typeof encoded !== 'string' || encoded.length > maxEncodedLength ||
      !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    return fail(400, 'image', 'Please upload a valid JPEG photo within the upload limit.');
  }
  const image = Buffer.from(encoded.slice(encoded.indexOf(',') + 1), 'base64');
  const size = readJpegSize(image);
  if (!size) return fail(400, 'image', 'The photo could not be decoded as a JPEG.');
  if ([size.width, size.height].some(value => value <= 200 || value >= 4096)) {
    return fail(400, 'resolution', 'Use a photo between 201 and 4095 pixels on each side.');
  }

  const key = process.env.AILABTOOLS_API_KEY;
  if (!key) return fail(503, 'configuration', 'Photo analysis is unavailable. You can use the skin quiz.');
  const body = new FormData();
  body.append('image', new Blob([image], { type: 'image/jpeg' }), 'selfie.jpg');
  body.append('face_quality_control', '1');
  body.append('return_rect_confidence', '1');
  body.append('return_maps', 'red_area');

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'ailabapi-api-key': key },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(24000)
    });
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw error;
      if (response.status === 200) return fail(502, 'invalid_response', 'Photo analysis returned an unreadable response.');
      return fail(...upstreamFailure(response.status));
    }
    const invalidErrorCode = object(payload) && Object.hasOwn(payload, 'error_code') && payload.error_code !== 0;
    if (response.status !== 200 || invalidErrorCode || upstreamCode(payload)) {
      return fail(...upstreamFailure(response.status, payload));
    }
    const metrics = normalizeAdvanced(payload?.result);
    if (!metrics) return fail(422, 'no_observations', 'There is not enough information to analyze your skin. Retake the photo in good lighting or use the skin quiz.');
    return res.status(200).json({
      metrics,
      warnings: Array.isArray(payload.warning) && payload.warning.includes('imporper_headpose') ? ['imporper_headpose'] : [],
      faceRectangle: rectangle(payload.face_rectangle)
    });
  } catch (error) {
    return error.name === 'TimeoutError' || error.name === 'AbortError'
      ? fail(...upstreamFailure(504))
      : fail(502, 'network', 'The photo analysis service could not be reached.');
  }
};
