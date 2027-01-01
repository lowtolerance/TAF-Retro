/* Optional diagnostics, synchronous software core only. No client-visible data.
 * A tag is a serial number of a captured triangle. Other RGBA16 writes
 * through fbwrite_16 invalidate it. Require an exact packed value match at
 * the physical VI read too (fills, CPU/DMA, copy cycles can bypass fbwrite).
 * A coincident same-value overwrite outside fbwrite can survive the check. */
static struct trace_write {
    uint32_t tag;
    uint16_t value;
} *trace_writes;
static uint32_t serial, current, first, vi_gamma;
static uint32_t owners[320*240], vi_tags[320*512];
void rbi_begin(void) { current=0; }
void rbi_write(uint32_t pos, uint16_t rgba) {
    if(trace_writes && pos<4194304)
        trace_writes[pos]=(struct trace_write){current,rgba};
}
void rbi_pixel(unsigned x,unsigned y,uint32_t pos,uint16_t rgba,unsigned gamma) {
    if(!x && !y)vi_gamma=gamma;
    if(!trace_writes || x>=320 || y>=512)return;
    vi_tags[y*320+x]=(pos<4194304 && trace_writes[pos].value==rgba)?trace_writes[pos].tag:0;
}
