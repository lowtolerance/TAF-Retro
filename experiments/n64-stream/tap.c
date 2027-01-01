// Linux libretro harness. Private little-endian pipes, single emulator instance.
#include <libretro.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <stdarg.h>
#include <sys/prctl.h>
#include <signal.h>
#include "ownership.inc"
#include "pre-rsp.inc"
static uint32_t words[1048576], nw, target, pad, total, active;
static uint16_t pixels[320*240];
static int16_t audio[65536];
static unsigned na;
static int format;
static uint32_t display, display_height;
void rbi_vi(uint32_t origin){display=origin;}
static uint32_t records[65536], used, chunks[2048], nchunks, samples;
static int16_t stereo[65536];
int mesh_room(void){return used+1100<=65536;}
void mesh_record(const uint32_t *h,const uint32_t *p,const uint16_t *tex) {
    unsigned n=h[8], count=h[1]*h[2];
    if(n>44 || count>2048 || !mesh_room())return;
    if(trace_writes)current=++serial;
    memcpy(records+used,h,36);used+=9;
    memcpy(records+used,p,n*4);used+=n;
    records[used+count/2]=0;
    memcpy(records+used,tex,count*2);used+=(count+1)/2;
}
// Capture each native stereo DMA submission before the frontend smoother.
void rbi_dma(const void *src,size_t size) {
    const unsigned char *p=src;
    size_t frames=size/4;
    if(!frames || frames>32768-samples || nchunks>=2048)return;
    chunks[nchunks++]=frames;
    for(size_t i=0;i<frames;i++,p+=4){
        stereo[2*samples]=(int16_t)(p[3]*256+p[2]);
        stereo[2*samples+1]=(int16_t)(p[1]*256+p[0]);
        samples++;
    }
}
static void logger(enum retro_log_level level,const char *s,...) {
    if(level<RETRO_LOG_WARN)return;
    va_list a; va_start(a,s); vfprintf(stderr,s,a); va_end(a);
}
void rbi_cmd(const uint32_t *p,unsigned n) {
    if(n>1048576-nw)abort();
    memcpy(words+nw,p,n*4); nw+=n;
    if(((p[0]>>24)&63)==63 && (p[0]&1023)==319)target=p[1]&0x3ffffff;
}
static bool env(unsigned c,void *data) {
    switch(c) {
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback*)data)->log=logger; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: format=*(enum retro_pixel_format*)data; return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char**)data="."; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
        struct retro_variable *v=data;
        if(!strcmp(v->key,"parallel-n64-gfxplugin"))v->value="angrylion";
        else if(!strcmp(v->key,"parallel-n64-rspplugin"))v->value="cxd4";
        else if(!strcmp(v->key,"parallel-n64-angrylion-multithread"))v->value="off";
        else if(!strcmp(v->key,"parallel-n64-angrylion-vioverlay"))v->value="Unfiltered";
        else {v->value=NULL;return false;}
        return true;
    }
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool*)data=true; return true;
    default:return false;
    }
}
static void poll(void){}
static int16_t input(unsigned p,unsigned d,unsigned idx,unsigned id){
    if(p)return 0;
    if(d==RETRO_DEVICE_ANALOG && idx==0 && id<2)
        return id?(((int)(pad>>5&1)-(int)(pad>>4&1))*26000):(((int)(pad>>7&1)-(int)(pad>>6&1))*26000);
    if(d==RETRO_DEVICE_JOYPAD && id<16)return pad>>id&1;
    return 0;
}
static void video(const void *data,unsigned w,unsigned h,size_t pitch){
    if(!data || !w || !h)return;
    display_height=h;
    if(!active++)fprintf(stderr,"Video %ux%u format %d pitch %zu\n",w,h,format,pitch);
    if(format!=RETRO_PIXEL_FORMAT_XRGB8888 || data==RETRO_HW_FRAME_BUFFER_VALID)abort();
    for(unsigned y=0;y<240;y++){
        const uint32_t *row=(const void*)((const char*)data+(y*h/240)*pitch);
        for(unsigned x=0;x<320;x++){
            if(trace_writes)owners[y*320+x]=w==320 && h<=512 ? vi_tags[(y*h/240)*320+x] : 0;
            unsigned c=row[x*w/320];
            pixels[y*320+x]=((c>>8)&0xf800)|((c>>5)&0x7c0)|((c>>2)&62)|1;
        }
    }
}
static size_t batch(const int16_t *a,size_t n){
    if(n>65536-na)abort();
    for(size_t i=0;i<n;i++)audio[na++]=((int)a[2*i]+a[2*i+1])/2;
    return n;
}
static void sample(int16_t l,int16_t r){int16_t a[]={l,r};batch(a,1);}
int main(int argc,char **argv){
    pre.enabled=argc==3 && (!strcmp(argv[2],"--geo") || !strcmp(argv[2],"--geo-audit"));
    if(argc==3 && (!strcmp(argv[2],"--audit") || !strcmp(argv[2],"--geo-audit"))){
        trace_writes=calloc(4194304,sizeof *trace_writes);
        if(!trace_writes)return 1;
    }else if(argc!=2 && !pre.enabled)return 1;
    prctl(PR_SET_PDEATHSIG,SIGTERM);
    FILE *out=fdopen(dup(1),"wb");dup2(2,1);
    FILE *file=fopen(argv[1],"rb");if(!file)return 2;
    fseek(file,0,SEEK_END);long size=ftell(file);rewind(file);
    if(size<4096||size>67108864)return 3;
    void *rom=malloc(size);if(!rom||fread(rom,1,size,file)!=size)return 4;
    fclose(file);
    retro_set_environment(env);retro_set_input_poll(poll);retro_set_input_state(input);
    retro_set_video_refresh(video);retro_set_audio_sample(sample);retro_set_audio_sample_batch(batch);
    retro_init();
    struct retro_game_info g={argv[1],rom,size,NULL};
    if(!retro_load_game(&g))return 5;
    struct retro_system_av_info av;retro_get_system_av_info(&av);
    fprintf(stderr,"Timing %.2f %.2f\n",av.timing.fps,av.timing.sample_rate);
    uint32_t request[2];
    while(fread(request,4,2,stdin)==2){
        pre.count=pre.used=pre.dropped=0;
        first=serial+1;
        pad=request[0];nw=na=used=nchunks=samples=0;
        if(!request[1]||request[1]>8)return 6;
        for(unsigned i=0;i<request[1];i++){retro_run();total++;}
        uint32_t header[]={total,nw,target,na,pad,active,used,nchunks,samples,display,display_height|(vi_gamma<<31)};
        fwrite(header,4,11,out);fwrite(words,4,nw,out);fwrite(pixels,2,320*240,out);fwrite(audio,2,na,out);
        fwrite(records,4,used,out);fwrite(chunks,4,nchunks,out);fwrite(stereo,4,samples,out);
        if(trace_writes){
            uint32_t info[]={first,serial,vi_gamma};
            fwrite(info,4,3,out);
            fwrite(owners,4,320*240,out);
        }
        if(pre.enabled){
            uint32_t info[]={pre.count,pre.used,pre.dropped};
            fwrite(info,4,3,out);
            fwrite(pre.records,4,pre.used,out);
        }
        if(fflush(out))break;
    }
    retro_unload_game();retro_deinit();free(rom);
}
