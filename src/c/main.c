// Sectograph Events - companion watchapp
//
// A separate Pebble watchapp (its own UUID) that complements the Sectograph
// watchface. Watchfaces get no button input, so the interactive calendar
// features live here: browse today's events in a menu and open one for detail.
//
// Data comes from the same ICS calendar as the watchface, fetched independently
// by this app's PebbleKit JS (see src/pkjs/index.js) and sent over AppMessage:
//   KEY_COUNT (int)                         - number of events for today
//   then per event: KEY_INDEX (int) + KEY_TITLE / KEY_TIME / KEY_LOC (strings)
//
// Write actions (quick-create / RSVP / time-block) need calendar WRITE access
// (Google Calendar API OAuth or CalDAV) - a later milestone. The detail view
// notes this rather than faking it.

#include <pebble.h>

#define MAX_EV 32

typedef struct {
  char title[48];
  char time[24];
  char loc[64];
} EvRow;

static Window     *s_window;
static MenuLayer  *s_menu;

static Window     *s_detail_window;
static ScrollLayer *s_detail_scroll;
static TextLayer  *s_detail_text;
static char        s_detail_buf[320];

static EvRow s_rows[MAX_EV];
static int   s_count;      // events expected for today
static bool  s_loaded;     // a KEY_COUNT has arrived (distinguishes loading vs empty)

// ---------------------------------------------------------------------------
// Detail window
// ---------------------------------------------------------------------------

static void detail_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);

  s_detail_scroll = scroll_layer_create(b);
  scroll_layer_set_click_config_onto_window(s_detail_scroll, window);

  s_detail_text = text_layer_create(GRect(4, 0, b.size.w - 8, 2000));
  text_layer_set_text(s_detail_text, s_detail_buf);
  text_layer_set_font(s_detail_text, fonts_get_system_font(FONT_KEY_GOTHIC_18));
  text_layer_set_overflow_mode(s_detail_text, GTextOverflowModeWordWrap);

  GSize used = text_layer_get_content_size(s_detail_text);
  text_layer_set_size(s_detail_text, GSize(b.size.w - 8, used.h + 8));
  scroll_layer_set_content_size(s_detail_scroll, GSize(b.size.w, used.h + 12));

  scroll_layer_add_child(s_detail_scroll, text_layer_get_layer(s_detail_text));
  layer_add_child(root, scroll_layer_get_layer(s_detail_scroll));
}

static void detail_window_unload(Window *window) {
  text_layer_destroy(s_detail_text);
  scroll_layer_destroy(s_detail_scroll);
}

static void show_detail(int i) {
  if (i < 0 || i >= s_count) return;
  EvRow *e = &s_rows[i];
  snprintf(s_detail_buf, sizeof(s_detail_buf), "%s\n\n%s%s%s\n\n— RSVP / create needs Google sign-in (coming soon)",
           e->title[0] ? e->title : "(untitled)",
           e->time,
           e->loc[0] ? "\n" : "",
           e->loc);

  if (!s_detail_window) {
    s_detail_window = window_create();
    window_set_window_handlers(s_detail_window, (WindowHandlers) {
      .load = detail_window_load,
      .unload = detail_window_unload,
    });
  }
  window_stack_push(s_detail_window, true);
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

static uint16_t menu_num_rows(MenuLayer *menu, uint16_t section, void *ctx) {
  return s_count > 0 ? s_count : 1;  // 1 row for the loading / empty message
}

static void menu_draw_row(GContext *ctx, const Layer *cell, MenuIndex *ci, void *cb) {
  if (s_count <= 0) {
    menu_cell_basic_draw(ctx, cell,
        s_loaded ? "No events today" : "Loading…",
        s_loaded ? "Add ICS URL in settings" : NULL, NULL);
    return;
  }
  EvRow *e = &s_rows[ci->row];
  menu_cell_basic_draw(ctx, cell, e->title[0] ? e->title : "(untitled)", e->time, NULL);
}

static void menu_select(MenuLayer *menu, MenuIndex *ci, void *cb) {
  show_detail(ci->row);
}

// ---------------------------------------------------------------------------
// AppMessage
// ---------------------------------------------------------------------------

static void inbox_received(DictionaryIterator *it, void *ctx) {
  Tuple *count = dict_find(it, MESSAGE_KEY_KEY_COUNT);
  if (count) {
    s_count = count->value->int32;
    if (s_count > MAX_EV) s_count = MAX_EV;
    if (s_count < 0) s_count = 0;
    s_loaded = true;
    for (int i = 0; i < MAX_EV; i++) {
      s_rows[i].title[0] = 0;
      s_rows[i].time[0]  = 0;
      s_rows[i].loc[0]   = 0;
    }
    if (s_menu) menu_layer_reload_data(s_menu);
    return;
  }

  Tuple *idx = dict_find(it, MESSAGE_KEY_KEY_INDEX);
  if (idx) {
    int i = idx->value->int32;
    if (i >= 0 && i < MAX_EV) {
      Tuple *ti = dict_find(it, MESSAGE_KEY_KEY_TITLE);
      Tuple *tm = dict_find(it, MESSAGE_KEY_KEY_TIME);
      Tuple *lo = dict_find(it, MESSAGE_KEY_KEY_LOC);
      if (ti) strncpy(s_rows[i].title, ti->value->cstring, sizeof(s_rows[i].title) - 1);
      if (tm) strncpy(s_rows[i].time,  tm->value->cstring, sizeof(s_rows[i].time)  - 1);
      if (lo) strncpy(s_rows[i].loc,   lo->value->cstring, sizeof(s_rows[i].loc)   - 1);
      if (s_menu) menu_layer_reload_data(s_menu);
    }
  }
}

// ---------------------------------------------------------------------------
// Window lifecycle
// ---------------------------------------------------------------------------

static void window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);

  s_menu = menu_layer_create(bounds);
  menu_layer_set_callbacks(s_menu, NULL, (MenuLayerCallbacks) {
    .get_num_rows = menu_num_rows,
    .draw_row = menu_draw_row,
    .select_click = menu_select,
  });
  menu_layer_set_click_config_onto_window(s_menu, window);
  layer_add_child(root, menu_layer_get_layer(s_menu));
}

static void window_unload(Window *window) {
  menu_layer_destroy(s_menu);
  if (s_detail_window) window_destroy(s_detail_window);
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

static void init(void) {
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers) {
    .load = window_load,
    .unload = window_unload,
  });
  window_stack_push(s_window, true);

  app_message_register_inbox_received(inbox_received);
  app_message_open(app_message_inbox_size_maximum(), app_message_outbox_size_maximum());
}

static void deinit(void) {
  window_destroy(s_window);
}

int main(void) {
  init();
  app_event_loop();
  deinit();
}
