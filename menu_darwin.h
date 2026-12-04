#ifndef WPMU_MENU_DARWIN_H
#define WPMU_MENU_DARWIN_H

// wpmuFixEditMenu re-wires the Edit menu's Undo and Redo items so they no longer claim Cmd+Z and
// Shift+Cmd+Z: the page (code editor or text field) handles those keys itself. The items stay in the
// menu and, when clicked, call goEditAction (0 = undo, 1 = redo). It also adds the application menu's "Settings..." item
// (Cmd-,), which calls goEditAction(2).
void wpmuFixEditMenu(void);

// wpmuSetMenuTooltips sets the hover text of native menu items found by their path of titles:
// spec is one item per line, the titles and then the text separated by 0x1f.
void wpmuSetMenuTooltips(const char *spec);

#endif
