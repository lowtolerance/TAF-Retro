/* Private cxd4 input probe. Snapshot at task dispatch, before the first
 * instruction. DMA only selects pages from this immutable snapshot.
 * No guest data, addresses or task identifiers travel over the terminal.
 * Little-endian, synchronous ParaLLEl-N64 harness only. */
enum { PAGE_BYTES=4096, PAGES=2048, TASK_LIMIT=16, PAGE_LIMIT=384,
       TASK_WORDS=1048576 };
static struct {
    unsigned active, enabled, size, count, used, dropped, root, length, signature;
    uint8_t snapshot[PAGES*PAGE_BYTES], previous[PAGES*PAGE_BYTES];
    uint8_t read[PAGES], known[PAGES];
    uint32_t records[TASK_WORDS];
} pre;

void geo_read(unsigned address) {
    if(pre.active && address<pre.size)pre.read[address/PAGE_BYTES]=1;
}
void geo_begin(const void *memory,unsigned size,const void *spmem) {
    if(!pre.enabled || pre.active)return;
    const uint32_t *dmem=spmem;
    pre.size=(size>sizeof pre.snapshot?sizeof pre.snapshot:size)&~(PAGE_BYTES-1u);
    pre.root=dmem[0xff0/4]&0xffffffu;
    pre.length=dmem[0xff4/4];
    if(pre.root>=pre.size || (pre.root&7) || pre.count>=TASK_LIMIT){
        pre.dropped++;
        return;
    }
    memcpy(pre.snapshot,memory,pre.size);
    memset(pre.read,0,sizeof pre.read);
    pre.active=1;
    geo_read(pre.root);
    /* Identify the program by its first kilobyte, independent of location.
       The host explicitly opts in to known display list formats. */
    unsigned start=dmem[0xfd0/4]&0xffffffu;
    pre.signature=2166136261u;
    if(start<=pre.size-1024)
        for(unsigned i=start;i<start+1024;i++)
            pre.signature=(pre.signature^pre.snapshot[i])*16777619u;
}
void geo_end(void) {
    if(!pre.active)return;
    pre.active=0;
    unsigned total=0;
    for(unsigned i=0;i<PAGES;i++)total+=pre.read[i];
    if(total>PAGE_LIMIT || pre.used+4+total*(1+PAGE_BYTES/4)>TASK_WORDS){
        pre.dropped++;
        return;
    }
    pre.count++;
    pre.records[pre.used++]=pre.root;
    pre.records[pre.used++]=pre.length;
    pre.records[pre.used++]=pre.signature;
    pre.records[pre.used++]=total;
    for(unsigned i=0;i<PAGES;i++)if(pre.read[i]){
        const uint8_t *src=pre.snapshot+i*PAGE_BYTES;
        uint8_t *old=pre.previous+i*PAGE_BYTES;
        if(pre.known[i] && !memcmp(src,old,PAGE_BYTES)){
            pre.records[pre.used++]=i;
        }else{
            pre.known[i]=1;
            pre.records[pre.used++]=i|0x80000000u;
            memcpy(&pre.records[pre.used],src,PAGE_BYTES);
            memcpy(old,src,PAGE_BYTES);
            pre.used+=PAGE_BYTES/4;
        }
    }
}
