import { LIMITS } from '../config.mjs';

const UTF8_LOSSY = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
const GB18030_LOSSY = new TextDecoder('gb18030', { fatal: false, ignoreBOM: true });

function countReplacementChars(str) {
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) === 0xfffd) count++;
  }
  return count;
}

export function decodeOutputBuffer(buf) {
  const utf8Text = UTF8_LOSSY.decode(buf);
  if (!utf8Text.length) return { text: utf8Text, encoding: 'utf-8' };
  const badUtf8 = countReplacementChars(utf8Text);
  if (badUtf8 > 0 && badUtf8 / utf8Text.length > 0.02) {
    const gbText = GB18030_LOSSY.decode(buf);
    const badGb = countReplacementChars(gbText);
    if (badGb < badUtf8 * 0.5) return { text: gbText, encoding: 'gb18030' };
  }
  return { text: utf8Text, encoding: 'utf-8' };
}

export function createCapture(head = LIMITS.outputHeadBytes, tail = LIMITS.outputTailBytes, { slackBytes = 0 } = {}) {
  const first = Buffer.allocUnsafe(head);
  let firstLength = 0;
  const last = Buffer.allocUnsafe(tail);
  let lastLength = 0;
  let total = 0;
  const safeSlack = Number.isFinite(slackBytes) && slackBytes > 0 ? Math.floor(slackBytes) : 0;
  const slackCap = safeSlack > 0 ? head + tail + safeSlack : 0;
  let slackChunks = slackCap > 0 ? [] : null;

  function tailBytes(n = LIMITS.subagentTailBytes) {
    if (n <= 0) return Buffer.alloc(0);
    const end = last.subarray(0, lastLength);
    const bytes = lastLength >= n ? end : Buffer.concat([first.subarray(0, firstLength), end]);
    return bytes.subarray(-n);
  }

  return {
    push(chunk, skipped = 0) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      if (slackChunks !== null) {
        if (skipped > 0 || total + buf.length > slackCap) {
          slackChunks = null;
        } else if (buf.length > 0) {
          slackChunks.push(Buffer.from(buf));
        }
      }
      const copied = buf.copy(first, firstLength);
      firstLength += copied;
      total += skipped + buf.length;
      const start = Math.max(copied, buf.length - tail);
      const added = buf.length - start;
      if (added) {
        const keep = Math.min(lastLength, tail - added);
        if (keep && keep < lastLength) last.copyWithin(0, lastLength - keep, lastLength);
        buf.copy(last, keep, start);
        lastLength = keep + added;
      }
    },
    get bytes() { return total; },
    tailBytes,
    tailText(n) {
      const raw = tailBytes(n);
      const decoded = decodeOutputBuffer(raw);
      if (decoded.encoding === 'utf-8' && total > raw.length && raw.length > 0 && (raw[0] & 0xc0) === 0x80) {
        let skip = 0;
        while (skip < raw.length && skip < 3 && (raw[skip] & 0xc0) === 0x80) skip++;
        return UTF8_LOSSY.decode(raw.subarray(skip));
      }
      return decoded.text;
    },
    result() {
      if (slackChunks !== null && total <= slackCap) {
        const decoded = decodeOutputBuffer(Buffer.concat(slackChunks));
        return {
          output: decoded.text,
          truncated: false,
          ...(decoded.encoding !== 'utf-8' ? { encoding: decoded.encoding } : {}),
        };
      }
      const start = first.subarray(0, firstLength);
      const end = last.subarray(0, lastLength);
      const omitted = total - start.length - lastLength;
      if (omitted <= 0) {
        const decoded = decodeOutputBuffer(Buffer.concat([start, end]));
        return {
          output: decoded.text,
          truncated: false,
          ...(decoded.encoding !== 'utf-8' ? { encoding: decoded.encoding } : {}),
        };
      }
      const startDec = decodeOutputBuffer(start);
      const endDec = decodeOutputBuffer(end);
      let useGb = false;
      if (startDec.encoding === 'gb18030' || endDec.encoding === 'gb18030') {
        const startUtf8 = startDec.encoding === 'gb18030' ? UTF8_LOSSY.decode(start) : startDec.text;
        const endUtf8 = endDec.encoding === 'gb18030' ? UTF8_LOSSY.decode(end) : endDec.text;
        const startGb = startDec.encoding === 'gb18030' ? startDec.text : GB18030_LOSSY.decode(start);
        const endGb = endDec.encoding === 'gb18030' ? endDec.text : GB18030_LOSSY.decode(end);
        const totalBadUtf8 = countReplacementChars(startUtf8) + countReplacementChars(endUtf8);
        const totalBadGb = countReplacementChars(startGb) + countReplacementChars(endGb);
        useGb = totalBadUtf8 > 0 && totalBadGb < totalBadUtf8 * 0.5;
      }
      if (useGb) {
        const startText = startDec.encoding === 'gb18030' ? startDec.text : GB18030_LOSSY.decode(start);
        const endText = endDec.encoding === 'gb18030' ? endDec.text : GB18030_LOSSY.decode(end);
        return {
          output: `${startText}\n[… ${omitted} bytes omitted …]\n${endText}`,
          truncated: true,
          encoding: 'gb18030',
        };
      }
      const startText = startDec.encoding === 'utf-8' ? startDec.text : UTF8_LOSSY.decode(start);
      const endText = endDec.encoding === 'utf-8' ? endDec.text : UTF8_LOSSY.decode(end);
      return {
        output: `${startText}\n[… ${omitted} bytes omitted …]\n${endText}`,
        truncated: true,
      };
    },
  };
}
