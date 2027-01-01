/* Insert inside Angrylion's rdp_cmd, after command decode, before dispatch.
 * Read-only capture. Only worker zero, only synchronous software rendering.
 * Submit raw commands and decoded TMEM, never addresses as client data. */
if (wid == 0) { extern void rbi_begin(void); rbi_begin(); }
if (wid == 0 && cmd_id >= 8 && cmd_id <= 15 && (cmd_id & 2) &&
    state[wid].fb_width == 320) {
    extern int mesh_room(void);
    extern void mesh_record(const uint32_t *, const uint32_t *, const uint16_t *);
    const unsigned tile_id = (args[0] >> 16) & 7;
    const struct tile *desc = &state[wid].tile[tile_id];
    int tw = 1 + ((int)desc->sh - desc->sl)/4;
    int th = 1 + ((int)desc->th - desc->tl)/4;
    if (tw>0 && th>0 && tw<=64 && th<=64 && tw*th<=2048 &&
        desc->format<=4 && !state[wid].other_modes.en_tlut && mesh_room()) {
        uint16_t colors[2048];
        unsigned flags = (state[wid].other_modes.persp_tex_en ? 1:0) |
                         (state[wid].other_modes.z_compare_en ? 2:0) |
                         (state[wid].other_modes.z_update_en ? 4:0);
        const struct color pc=state[wid].prim_color,fc=state[wid].fog_color;
        const uint32_t header[9]={state[wid].fb_address, tw, th, desc->sl, desc->tl,
            flags, ((pc.r&255)<<16)|((pc.g&255)<<8)|(pc.b&255),
            ((fc.r&255)<<16)|((fc.g&255)<<8)|(fc.b&255), rdp_commands[cmd_id].length/4};
        for(int y=0;y<th;y++)for(int x=0;x<tw;x++){
            struct color c={0};
            fetch_texel(wid,&c,x,y,tile_id);
            colors[y*tw+x]=((c.r&248)>>3)|((c.g&248)<<2)|((c.b&248)<<7)|(c.a>=128?32768:0);
        }
        mesh_record(header,args,colors);
    }
}
