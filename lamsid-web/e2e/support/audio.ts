/** A short mono 16-bit PCM WAV of a sine tone, so that no binary fixture is committed. */
export function toneWav(frequency = 440, seconds = 0.4): Buffer {
	const sampleRate = 8000;
	const samples = Math.round(sampleRate * seconds);
	const data = samples * 2;
	const wav = Buffer.alloc(44 + data);
	wav.write("RIFF", 0, "ascii");
	wav.writeUInt32LE(36 + data, 4);
	wav.write("WAVE", 8, "ascii");
	wav.write("fmt ", 12, "ascii");
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(sampleRate, 24);
	wav.writeUInt32LE(sampleRate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36, "ascii");
	wav.writeUInt32LE(data, 40);
	for (let i = 0; i < samples; i++) {
		const value = Math.sin((2 * Math.PI * frequency * i) / sampleRate);
		wav.writeInt16LE(Math.round(value * 0x3fff), 44 + i * 2);
	}
	return wav;
}
