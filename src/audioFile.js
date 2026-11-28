// OpenAI identifies the format from the file name, so the extension has to
// match the recorder's real container ("audio/mp4;codecs=mp4a.40.2" -> mp4).
const AUDIO_EXTENSIONS = {
  mp4: 'mp4', 'x-m4a': 'm4a', m4a: 'm4a', aac: 'm4a', mpeg: 'mp3', mp3: 'mp3',
  webm: 'webm', ogg: 'ogg', wav: 'wav', 'x-wav': 'wav', flac: 'flac',
};

export function audioFileName(type) {
  const sub = String(type || '').split(';')[0].trim().toLowerCase().split('/')[1] || '';
  return `recording.${AUDIO_EXTENSIONS[sub] || 'webm'}`;
}
