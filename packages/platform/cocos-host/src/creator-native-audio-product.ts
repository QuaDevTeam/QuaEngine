/** Static macOS audio product; imported clips only, bounded decoded PCM and processing. */
export const CREATOR_MAC_AUDIO_SOURCE = String.raw`
#import <AVFoundation/AVFoundation.h>
#include "bindings/jswrapper/SeApi.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <list>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
namespace {
constexpr double outputRate = 44100;
constexpr size_t maxBytes = 256 * 1024 * 1024;
constexpr size_t maxShortSfxBytes = 1024 * 1024;
constexpr size_t maxShortSfxCacheBytes = 8 * 1024 * 1024;
constexpr double headRadius = 0.0875;
constexpr double soundSpeed = 343.0;
constexpr double piVal = 3.14159265358979323846;
struct Filter {
  std::array<double,5> c{}; double z1[2]{}, z2[2]{};
  double processMono(double v) {
    double o = c[0] * v + z1[0];
    z1[0] = c[1] * v - c[3] * o + z2[0];
    z2[0] = c[2] * v - c[4] * o;
    return std::isfinite(o) ? o : 0.0;
  }
};
struct EarHrtf {
  std::array<double,256> delay{};
  size_t writeIdx = 0;
  double curDelay = 0, targetDelay = 0, curGain = 1, targetGain = 1;
  double hsB0 = 1, hsB1 = 0, hsA1 = 0, hsX1 = 0, hsY1 = 0;
  Filter fb{}, notch{}, concha{};
  void reset() { delay.fill(0); writeIdx = 0; hsX1 = hsY1 = 0; fb = Filter{}; notch = Filter{}; concha = Filter{}; }
  double process(double x, double smooth) {
    delay[writeIdx] = x;
    curDelay += (targetDelay - curDelay) * smooth;
    curGain += (targetGain - curGain) * smooth;
    double d = std::clamp(curDelay, 1.0, 250.0);
    size_t di = static_cast<size_t>(std::floor(d));
    double frac = d - di;
    double y0 = delay[(writeIdx - di + 1) & 255], y1 = delay[(writeIdx - di) & 255];
    double y2 = delay[(writeIdx - di - 1) & 255], y3 = delay[(writeIdx - di - 2) & 255];
    double c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    double delayed = y1 + frac * (c1 + frac * (c2 + frac * c3));
    writeIdx = (writeIdx + 1) & 255;
    double y = hsB0 * delayed + hsB1 * hsX1 - hsA1 * hsY1;
    hsX1 = delayed; hsY1 = std::isfinite(y) ? y : 0.0;
    return concha.processMono(notch.processMono(fb.processMono(hsY1))) * curGain;
  }
};
struct SpatialState {
  bool enabled = false;
  int panningModel = 0, distanceModel = 1;
  double pos[3]{0,0,-1}, orient[3]{0,0,1};
  double refDist = 1, maxDist = 10000, rolloff = 1, coneInner = 360, coneOuter = 360, coneOuterGain = 0;
  double eqL = 1, eqR = 1, tgtEqL = 1, tgtEqR = 1;
  bool initialized = false;
  EarHrtf left{}, right{};
  Filter air{};
};
struct ListenerState { double pos[3]{0,0,0}, fwd[3]{0,0,-1}, up[3]{0,1,0}; };
struct PcmClip {
  std::string path;
  std::vector<float> pcm;
  size_t frames = 0;
  double sampleRate = 44100;
  size_t byteSize() const { return pcm.size() * sizeof(float); }
};
struct Track {
  std::shared_ptr<PcmClip> clip;
  std::array<Filter,48> filters{};
  size_t filterCount = 0, frames = 0;
  double sampleRate = 44100, position = 0, gain = 1, rate = 1;
  bool playing = false, loop = false, ended = false;
  SpatialState spatial{};
  std::array<float,4096> output{};
  size_t outputCursor = 0, outputCount = 0;
};
std::mutex controls;
std::map<int,std::shared_ptr<Track>> tracks;
std::map<std::string,std::weak_ptr<PcmClip>> activeClips;
std::list<std::pair<std::string,std::shared_ptr<PcmClip>>> shortSfxCache;
size_t shortSfxCacheBytes = 0;
ListenerState listenerState{};
size_t decodedBytes = 0;
int serial = 0;
AVAudioEngine *engine = nil;
AVAudioSourceNode *source = nil;
void setHeadShadow(EarHrtf &e, double alpha) {
  double w0 = 2.0 * soundSpeed / headRadius, k = 2.0 * outputRate, inv = 1.0 / (k + w0);
  e.hsB0 = (alpha * k + w0) * inv; e.hsB1 = (w0 - alpha * k) * inv; e.hsA1 = (w0 - k) * inv;
}
void setHighShelf(Filter &f, double freq, double gainDb) {
  double fr = std::clamp(freq, 40.0, outputRate * 0.45), A = std::pow(10.0, gainDb / 40.0);
  double w = 2.0 * piVal * fr / outputRate, s = std::sin(w), c = std::cos(w);
  double t = std::sqrt(2.0 * A) * s;
  double a0 = (A + 1) - (A - 1) * c + t;
  f.c = { A*((A+1)+(A-1)*c+t)/a0, -2*A*((A-1)+(A+1)*c)/a0, A*((A+1)+(A-1)*c-t)/a0, 2*((A-1)-(A+1)*c)/a0, ((A+1)-(A-1)*c-t)/a0 };
}
void setPeaking(Filter &f, double freq, double q, double gainDb) {
  double fr = std::clamp(freq, 40.0, outputRate * 0.45), A = std::pow(10.0, gainDb / 40.0);
  double w = 2.0 * piVal * fr / outputRate, s = std::sin(w), c = std::cos(w), alpha = s / (2.0 * std::max(0.25, q));
  double a0 = 1.0 + alpha / A;
  f.c = { (1.0 + alpha * A)/a0, (-2.0 * c)/a0, (1.0 - alpha * A)/a0, (-2.0 * c)/a0, (1.0 - alpha / A)/a0 };
}
// The ear model of quajs_audio_hrtf (packages/native), without its room. Change both together.
void recomputeSpatial(SpatialState &sp) {
  if (!sp.enabled) { sp.initialized = false; return; }
  auto norm = [](double x, double y, double z, double fx, double fy, double fz) -> std::array<double,3> {
    double l = std::sqrt(x*x+y*y+z*z); return l > 1e-8 ? std::array<double,3>{x/l,y/l,z/l} : std::array<double,3>{fx,fy,fz};
  };
  auto fwd = norm(listenerState.fwd[0], listenerState.fwd[1], listenerState.fwd[2], 0, 0, -1);
  auto upIn = norm(listenerState.up[0], listenerState.up[1], listenerState.up[2], 0, 1, 0);
  auto rx = norm(fwd[1]*upIn[2]-fwd[2]*upIn[1], fwd[2]*upIn[0]-fwd[0]*upIn[2], fwd[0]*upIn[1]-fwd[1]*upIn[0], 1, 0, 0);
  auto ux = norm(rx[1]*fwd[2]-rx[2]*fwd[1], rx[2]*fwd[0]-rx[0]*fwd[2], rx[0]*fwd[1]-rx[1]*fwd[0], 0, 1, 0);
  double rel[3] = { sp.pos[0]-listenerState.pos[0], sp.pos[1]-listenerState.pos[1], sp.pos[2]-listenerState.pos[2] };
  double dist = std::max(1e-4, std::sqrt(rel[0]*rel[0]+rel[1]*rel[1]+rel[2]*rel[2]));
  double xl = rel[0]*rx[0]+rel[1]*rx[1]+rel[2]*rx[2];
  double yl = rel[0]*ux[0]+rel[1]*ux[1]+rel[2]*ux[2];
  double zl = -(rel[0]*fwd[0]+rel[1]*fwd[1]+rel[2]*fwd[2]);
  double az = std::atan2(xl, -zl), el = std::atan2(yl, std::hypot(xl, zl));
  double refD = std::max(1e-4, sp.refDist), maxD = std::max(refD, sp.maxDist), roll = std::max(0.0, sp.rolloff);
  double distGain = sp.distanceModel == 0 ? std::clamp(1.0 - roll * (std::clamp(dist, refD, maxD) - refD) / std::max(1e-6, maxD - refD), 0.0, 1.0)
    : sp.distanceModel == 2 ? std::pow(std::max(dist, refD) / refD, -roll)
    : refD / (refD + roll * (std::max(dist, refD) - refD));
  double coneGain = 1.0;
  if (sp.coneInner < 360.0 || sp.coneOuter < 360.0) {
    auto d2l = norm(-rel[0], -rel[1], -rel[2], 0, 0, 1);
    auto ori = norm(sp.orient[0], sp.orient[1], sp.orient[2], 0, 0, 1);
    double ang = std::acos(std::clamp(d2l[0]*ori[0]+d2l[1]*ori[1]+d2l[2]*ori[2], -1.0, 1.0)) * 360.0 / piVal;
    double inn = std::clamp(sp.coneInner, 0.0, 360.0), outA = std::clamp(sp.coneOuter, inn, 360.0);
    if (ang >= outA) coneGain = std::clamp(sp.coneOuterGain, 0.0, 1.0);
    else if (ang > inn) coneGain = 1.0 + (std::clamp(sp.coneOuterGain, 0.0, 1.0) - 1.0) * (ang - inn) / std::max(1e-6, outA - inn);
  }
  double totalGain = std::clamp(distGain * coneGain, 0.0, 4.0);
  double sinAz = std::clamp(xl / dist, -1.0, 1.0);
  double pan = 0.5 * (sinAz + 1.0);
  sp.tgtEqL = totalGain * std::cos(pan * piVal * 0.5);
  sp.tgtEqR = totalGain * std::sin(pan * piVal * 0.5);
  double alphaR = std::acos(sinAz), alphaL = piVal - alphaR;
  auto woodworth = [](double a) { double p = a <= piVal*0.5 ? headRadius*(1.0-std::cos(a)) : headRadius*(1.0+a-piVal*0.5); return p / soundSpeed; };
  double dL = woodworth(alphaL), dR = woodworth(alphaR), dMin = std::min(dL, dR);
  sp.left.targetDelay = 1.0 + (dL - dMin) * outputRate; sp.right.targetDelay = 1.0 + (dR - dMin) * outputRate;
  setHighShelf(sp.air, 5000.0, -std::min(10.0, 0.55 * std::max(0.0, dist - 1.0)));
  double nearF = dist < 1.0 ? std::clamp((1.0 - dist) / 0.85, 0.0, 1.0) : 0.0;
  double earL = std::max(0.04, std::hypot(std::hypot(xl + headRadius, yl), zl));
  double earR = std::max(0.04, std::hypot(std::hypot(xl - headRadius, yl), zl));
  double nearL = 1.0 + nearF * (std::clamp(dist / earL, 0.4, 1.85) - 1.0);
  double nearR = 1.0 + nearF * (std::clamp(dist / earR, 0.4, 1.85) - 1.0);
  sp.left.targetGain = totalGain * (1.0 + 0.1 * std::cos(alphaL)) * nearL;
  sp.right.targetGain = totalGain * (1.0 + 0.1 * std::cos(alphaR)) * nearR;
  auto hsAlpha = [](double a) { double sc = std::min(1.0, a / (150.0 * piVal / 180.0)) * piVal; return std::min(1.7, 1.07 + 0.93 * std::cos(sc)); };
  setHeadShadow(sp.left, hsAlpha(alphaL)); setHeadShadow(sp.right, hsAlpha(alphaR));
  double fb = std::cos(az), sEl = std::sin(el);
  double behind = 0.5 * (1.0 - fb);
  double fbDb = 2.0 - 5.0*behind + 1.5*sEl, nF = 8200.0 + 2600.0*sEl - 600.0*behind, nDb = -3.0 - 5.0*behind + 1.5*std::max(0.0, sEl);
  double cF = 4200.0 + 450.0*sEl, cDb = fb + sEl;
  setHighShelf(sp.left.fb, 3100.0, fbDb); setHighShelf(sp.right.fb, 3100.0, fbDb);
  setPeaking(sp.left.notch, nF*(1.0+0.02*sinAz), 3.2, nDb); setPeaking(sp.right.notch, nF*(1.0-0.02*sinAz), 3.2, nDb);
  setPeaking(sp.left.concha, cF, 1.6, cDb); setPeaking(sp.right.concha, cF, 1.6, cDb);
  if (!sp.initialized) {
    sp.left.curDelay = sp.left.targetDelay; sp.right.curDelay = sp.right.targetDelay;
    sp.left.curGain = sp.left.targetGain; sp.right.curGain = sp.right.targetGain;
    sp.eqL = sp.tgtEqL; sp.eqR = sp.tgtEqR; sp.initialized = true;
  }
}
bool startEngine() {
  if (!engine) {
    engine = [[AVAudioEngine alloc] init];
    AVAudioFormat *format = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:outputRate channels:2];
    source = [[AVAudioSourceNode alloc] initWithFormat:format renderBlock:^OSStatus(BOOL *silent, const AudioTimeStamp *, AVAudioFrameCount count, AudioBufferList *buffers) {
      std::lock_guard<std::mutex> lock(controls);
      for (UInt32 ch=0; ch<buffers->mNumberBuffers; ++ch) std::fill_n(static_cast<float*>(buffers->mBuffers[ch].mData), count, 0.f);
      bool active = false;
      for (auto &entry : tracks) {
        Track &t = *entry.second;
        if (!t.playing || !t.frames) continue;
        active = true;
        for (size_t frame=0; frame<count; ++frame) {
          if (t.position >= t.frames) {
            if (t.loop) t.position = std::fmod(t.position, static_cast<double>(t.frames));
            else { t.position = t.frames; t.playing = false; t.ended = true; break; }
          }
          size_t a = static_cast<size_t>(t.position), b = a+1 < t.frames ? a+1 : t.loop ? 0 : a;
          double mix = t.position-a;
          double chOut[2]{0.0, 0.0};
          for (size_t channel=0; channel<2; ++channel) {
            double value = (t.clip->pcm[a*2+channel]*(1-mix)+t.clip->pcm[b*2+channel]*mix)*t.gain;
            for (size_t i=0; i<t.filterCount; ++i) {
              auto &f=t.filters[i];
              double out=f.c[0]*value+f.z1[channel];
              f.z1[channel]=f.c[1]*value-f.c[3]*out+f.z2[channel];
              f.z2[channel]=f.c[2]*value-f.c[4]*out;
              value=out;
            }
            chOut[channel] = value;
          }
          if (t.spatial.enabled) {
            constexpr double smooth = 1.0 - 0.998112; // ~12 ms @ 44.1 kHz
            double mono = t.spatial.air.processMono(0.5 * (chOut[0] + chOut[1]));
            if (t.spatial.panningModel == 1) {
              t.spatial.eqL += (t.spatial.tgtEqL - t.spatial.eqL) * smooth;
              t.spatial.eqR += (t.spatial.tgtEqR - t.spatial.eqR) * smooth;
              chOut[0] = mono * t.spatial.eqL;
              chOut[1] = mono * t.spatial.eqR;
            } else {
              chOut[0] = t.spatial.left.process(mono, smooth);
              chOut[1] = t.spatial.right.process(mono, smooth);
            }
          }
          for (size_t channel=0; channel<2; ++channel) {
            if (channel<buffers->mNumberBuffers) static_cast<float*>(buffers->mBuffers[channel].mData)[frame]+=static_cast<float>(chOut[channel]);
            if (!channel) { t.output[t.outputCursor]=static_cast<float>(chOut[0]); t.outputCursor=(t.outputCursor+1)%t.output.size(); t.outputCount=std::min(t.outputCount+1,t.output.size()); }
          }
          t.position += t.sampleRate/outputRate*t.rate;
        }
      }
      *silent = !active;
      return noErr;
    }];
    [engine attachNode:source];
    [engine connect:source to:engine.mainMixerNode format:format];
    [format release];
  }
  NSError *error = nil;
  return engine.running || [engine startAndReturnError:&error];
}
std::shared_ptr<Track> find(const se::ValueArray &args) {
  if (args.empty() || !args[0].isNumber()) return {};
  auto it=tracks.find(args[0].toInt32()); return it==tracks.end()?nullptr:it->second;
}
void field(se::Object *obj,const char *name,double value) { obj->setProperty(name,se::Value(value)); }
size_t computeResidentBytesLocked() {
  size_t sum = 0;
  for (auto it = activeClips.begin(); it != activeClips.end(); ) {
    if (auto sp = it->second.lock()) { sum += sp->byteSize(); ++it; }
    else it = activeClips.erase(it);
  }
  return sum;
}
void cacheShortSfxLocked(const std::shared_ptr<PcmClip> &clip) {
  size_t bytes = clip->byteSize();
  if (!bytes || bytes > maxShortSfxBytes) return;
  for (auto it = shortSfxCache.begin(); it != shortSfxCache.end(); ++it) {
    if (it->first == clip->path) {
      shortSfxCacheBytes -= it->second->byteSize();
      shortSfxCache.erase(it);
      break;
    }
  }
  while (!shortSfxCache.empty() && shortSfxCacheBytes + bytes > maxShortSfxCacheBytes) {
    shortSfxCacheBytes -= shortSfxCache.back().second->byteSize();
    shortSfxCache.pop_back();
  }
  shortSfxCache.emplace_front(clip->path, clip);
  shortSfxCacheBytes += bytes;
}
bool create(se::State &s) {
  if (s.args().size()!=1 || !s.args()[0].isString()) return false;
  std::string pathStr = s.args()[0].toString();
  {
    std::lock_guard<std::mutex> lock(controls);
    if (tracks.size() >= 32) return false;
    auto hit = activeClips.find(pathStr);
    if (hit != activeClips.end()) {
      if (auto shared = hit->second.lock()) {
        cacheShortSfxLocked(shared);
        auto t = std::make_shared<Track>();
        t->clip = shared; t->frames = shared->frames; t->sampleRate = shared->sampleRate;
        decodedBytes = computeResidentBytesLocked();
        int id = ++serial; tracks[id] = t; s.rval().setInt32(id);
        return true;
      }
      activeClips.erase(hit);
    }
  }
  @autoreleasepool {
    NSError *error=nil;
    NSString *path=[NSString stringWithUTF8String:pathStr.c_str()];
    AVAudioFile *file=[[AVAudioFile alloc] initForReading:[NSURL fileURLWithPath:path] commonFormat:AVAudioPCMFormatFloat32 interleaved:NO error:&error];
    if (!file) return false;
    const auto frames=file.length;
    if (frames<=0 || frames>64*1024*1024/sizeof(float)/2 || !file.processingFormat.channelCount) { [file release]; return false; }
    AVAudioPCMBuffer *buffer=[[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat frameCapacity:static_cast<AVAudioFrameCount>(frames)];
    if (![file readIntoBuffer:buffer error:&error]) { [buffer release]; [file release]; return false; }
    auto clip=std::make_shared<PcmClip>(); clip->path=pathStr; clip->frames=buffer.frameLength; clip->sampleRate=file.processingFormat.sampleRate;
    clip->pcm.resize(clip->frames*2);
    for (size_t i=0;i<clip->frames;++i) for (size_t ch=0;ch<2;++ch) clip->pcm[i*2+ch]=buffer.floatChannelData[std::min(ch,static_cast<size_t>(file.processingFormat.channelCount)-1)][i];
    [buffer release]; [file release];
    std::lock_guard<std::mutex> lock(controls);
    if (tracks.size()>=32) return false;
    auto existing = activeClips.find(pathStr);
    if (existing != activeClips.end()) {
      if (auto shared = existing->second.lock()) clip = shared;
    }
    size_t currentBytes = computeResidentBytesLocked();
    size_t addedBytes = (activeClips.count(pathStr) && !activeClips[pathStr].expired()) ? 0 : clip->byteSize();
    while (!shortSfxCache.empty() && currentBytes + addedBytes > maxBytes) {
      shortSfxCacheBytes -= shortSfxCache.back().second->byteSize();
      shortSfxCache.pop_back();
      currentBytes = computeResidentBytesLocked();
    }
    if (currentBytes + addedBytes > maxBytes) return false;
    activeClips[pathStr] = clip;
    cacheShortSfxLocked(clip);
    auto t=std::make_shared<Track>(); t->clip=clip; t->frames=clip->frames; t->sampleRate=clip->sampleRate;
    decodedBytes = computeResidentBytesLocked();
    int id=++serial; tracks[id]=t; s.rval().setInt32(id);
  }
  return true;
}
SE_BIND_FUNC(create)
bool project(se::State &s) {
  if (s.args().size()!=5 || !s.args()[4].isObject()) return false;
  uint8_t *bytes=nullptr; size_t length=0;
  if (!s.args()[4].toObject()->getArrayBufferData(&bytes,&length) || length%(sizeof(double)*5) || length>48*5*sizeof(double)) return false;
  size_t count=length/sizeof(double)/5;
  std::array<Filter,48> filters{};
  for (size_t i=0;i<count;++i) for (size_t j=0;j<5;++j) {
    double v; std::memcpy(&v,bytes+(i*5+j)*sizeof(double),sizeof(double));
    if (!std::isfinite(v)) return false; filters[i].c[j]=v;
  }
  double gain=s.args()[1].toDouble(), rate=s.args()[2].toDouble();
  if (!std::isfinite(gain) || gain<0 || !std::isfinite(rate) || rate<0.25 || rate>4) return false;
  std::lock_guard<std::mutex> lock(controls); auto t=find(s.args()); if (!t) return false;
  t->gain=gain; t->rate=rate; t->loop=s.args()[3].toBoolean();
  for (size_t i=0;i<count;++i) { if(i>=t->filterCount) t->filters[i]=Filter{}; t->filters[i].c=filters[i].c; }
  t->filterCount=count; s.rval().setBoolean(true); return true;
}
SE_BIND_FUNC(project)
bool control(se::State &s) {
  if (s.args().size()!=3) return false;
  int command=s.args()[1].toInt32();
  if (command==1 && !startEngine()) return false;
  std::lock_guard<std::mutex> lock(controls); auto t=find(s.args()); if (!t) return false;
  if (command==1) { if(t->ended) t->position=0; t->playing=true; t->ended=false; }
  else if (command==2) t->playing=false;
  else if (command==3 || command==4) {
    double ms=command==3?0:s.args()[2].toDouble();
    if (!std::isfinite(ms) || ms<0) return false;
    t->position=std::min(static_cast<double>(t->frames),ms*t->sampleRate/1000); t->ended=false;
    if(command==3) t->playing=false;
    for (auto &f:t->filters) { f.z1[0]=f.z1[1]=f.z2[0]=f.z2[1]=0; }
    t->spatial.left.reset(); t->spatial.right.reset(); t->spatial.air = Filter{}; t->spatial.initialized = false; recomputeSpatial(t->spatial);
    t->outputCount=0;
  } else return false;
  s.rval().setBoolean(true); return true;
}
SE_BIND_FUNC(control)
bool inspect(se::State &s) {
  std::lock_guard<std::mutex> lock(controls); auto t=find(s.args()); if(!t) return false;
  se::HandleObject out(se::Object::createPlainObject());
  field(out,"positionMs",t->position/t->sampleRate*1000); field(out,"durationMs",t->frames/t->sampleRate*1000);
  field(out,"playing",t->playing); field(out,"ended",t->ended); field(out,"gain",t->gain); field(out,"playbackRate",t->rate); field(out,"sampleRate",outputRate);
  if(s.args().size()>1 && s.args()[1].toBoolean()) {
    std::array<float,4096> pcm{};
    for(size_t i=0;i<t->outputCount;++i) pcm[i]=t->output[(t->outputCursor+t->output.size()-t->outputCount+i)%t->output.size()];
    se::HandleObject data(se::Object::createArrayBufferObject(pcm.data(),t->outputCount*sizeof(float)));
    out->setProperty("pcm",se::Value(data));
  }
  s.rval().setObject(out); return true;
}
SE_BIND_FUNC(inspect)
bool dispose(se::State &s) {
  bool empty;
  { std::lock_guard<std::mutex> lock(controls); auto t=find(s.args()); if(!t) return false;
    tracks.erase(s.args()[0].toInt32()); t.reset(); decodedBytes=computeResidentBytesLocked(); empty=tracks.empty(); }
  if(empty) [engine stop]; s.rval().setBoolean(true); return true;
}
SE_BIND_FUNC(dispose)
}
bool setSpatial(se::State &s) {
  if (s.args().size()!=2 || !s.args()[1].isObject()) return false;
  uint8_t *bytes=nullptr; size_t length=0;
  if (!s.args()[1].toObject()->getArrayBufferData(&bytes,&length) || length < 15*sizeof(double)) return false;
  double vals[15]{};
  for (size_t i=0; i<15; ++i) { std::memcpy(&vals[i], bytes + i*sizeof(double), sizeof(double)); if (!std::isfinite(vals[i])) return false; }
  std::lock_guard<std::mutex> lock(controls); auto t=find(s.args()); if (!t) return false;
  t->spatial.enabled = vals[0] > 0.5;
  t->spatial.panningModel = static_cast<int>(vals[1]);
  t->spatial.distanceModel = static_cast<int>(vals[2]);
  t->spatial.pos[0]=vals[3]; t->spatial.pos[1]=vals[4]; t->spatial.pos[2]=vals[5];
  t->spatial.orient[0]=vals[6]; t->spatial.orient[1]=vals[7]; t->spatial.orient[2]=vals[8];
  t->spatial.refDist=vals[9]; t->spatial.maxDist=vals[10]; t->spatial.rolloff=vals[11];
  t->spatial.coneInner=vals[12]; t->spatial.coneOuter=vals[13]; t->spatial.coneOuterGain=vals[14];
  recomputeSpatial(t->spatial);
  s.rval().setBoolean(true); return true;
}
SE_BIND_FUNC(setSpatial)
bool setListener(se::State &s) {
  if (s.args().size()!=1 || !s.args()[0].isObject()) return false;
  uint8_t *bytes=nullptr; size_t length=0;
  if (!s.args()[0].toObject()->getArrayBufferData(&bytes,&length) || length < 9*sizeof(double)) return false;
  double vals[9]{};
  for (size_t i=0; i<9; ++i) { std::memcpy(&vals[i], bytes + i*sizeof(double), sizeof(double)); if (!std::isfinite(vals[i])) return false; }
  std::lock_guard<std::mutex> lock(controls);
  listenerState.pos[0]=vals[0]; listenerState.pos[1]=vals[1]; listenerState.pos[2]=vals[2];
  listenerState.fwd[0]=vals[3]; listenerState.fwd[1]=vals[4]; listenerState.fwd[2]=vals[5];
  listenerState.up[0]=vals[6]; listenerState.up[1]=vals[7]; listenerState.up[2]=vals[8];
  for (auto &entry : tracks) recomputeSpatial(entry.second->spatial);
  s.rval().setBoolean(true); return true;
}
SE_BIND_FUNC(setListener)
bool registerQuaCreatorAudio(se::Object *global) {
  se::HandleObject bridge(se::Object::createPlainObject());
  bridge->defineFunction("create",_SE(create)); bridge->defineFunction("project",_SE(project)); bridge->defineFunction("setSpatial",_SE(setSpatial)); bridge->defineFunction("setListener",_SE(setListener)); bridge->defineFunction("control",_SE(control)); bridge->defineFunction("inspect",_SE(inspect)); bridge->defineFunction("dispose",_SE(dispose));
  global->setProperty("__quaCreatorAudio",se::Value(bridge));
  se::ScriptEngine::getInstance()->addBeforeCleanupHook([](){ [engine stop]; { std::lock_guard<std::mutex> lock(controls); tracks.clear(); shortSfxCache.clear(); shortSfxCacheBytes=0; activeClips.clear(); decodedBytes=0; } [source release]; [engine release]; source=nil; engine=nil; });
  return true;
}
`
