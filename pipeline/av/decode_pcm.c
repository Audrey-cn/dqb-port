/* Stage one unencrypted local HCA stream as interleaved float PCM.
 * Build against vgmstream's clHCA headers. No codec code is embedded here.
 * Usage: decode_pcm in.hca out.f32 (prints the exact WAV timing as JSON). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include "clhca.h"

static int unpack(FILE *in, FILE *out, clHCA *decoder) {
    unsigned char bytes[65536];
    if (fread(bytes, 1, 8, in) != 8) return 2;
    int len = clHCA_isOurFile(bytes, 8);
    if (len < 8 || len > (int)sizeof bytes) return 3;
    if (fread(bytes + 8, 1, len - 8, in) != (size_t)(len - 8)) return 4;
    if (clHCA_DecodeHeader(decoder, bytes, len) < 0) return 5;
    clHCA_stInfo info = {0};
    if (clHCA_getInfo(decoder, &info) < 0 || info.encryptionEnabled ||
        !info.blockSize || info.blockSize > sizeof bytes ||
        !info.channelCount || info.channelCount > 8 || info.samplesPerBlock != 1024 ||
        !info.samplingRate || !info.sampleCount) return 6;
    float pcm[1024 * 8];
    unsigned skip = info.encoderDelay;
    unsigned left = info.sampleCount;
    for (unsigned i = 0; i < info.blockCount; i++) {
        if (fread(bytes, 1, info.blockSize, in) != info.blockSize) return 7;
        if (clHCA_DecodeBlock(decoder, bytes, info.blockSize) < 0) return 8;
        clHCA_ReadSamples(decoder, pcm);
        unsigned begin = skip > 1024 ? 1024 : skip;
        skip -= begin;
        unsigned n = left < 1024 - begin ? left : 1024 - begin;
        if (fwrite(pcm + begin * info.channelCount, sizeof(float) * info.channelCount, n, out) != n) return 9;
        left -= n;
    }
    if (left || skip) return 10;
    printf("{\"samples\":%u,\"channels\":%u,\"rate\":%u,\"delay\":%u,\"padding\":%u}\n",
           info.sampleCount, info.channelCount, info.samplingRate, info.encoderDelay, info.encoderPadding);
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 3) return 1;
    FILE *in = fopen(argv[1], "rb");
    if (!in) return 1;
    FILE *out = fopen(argv[2], "wb");
    if (!out) { fclose(in); return 1; }
    clHCA *decoder = clHCA_new();
    int status = decoder ? unpack(in, out, decoder) : 1;
    if (decoder) clHCA_delete(decoder);
    fclose(in);
    return fclose(out) ? 11 : status;
}
