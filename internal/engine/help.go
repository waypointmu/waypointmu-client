// SPDX-License-Identifier: GPL-3.0-or-later

package engine

import (
	"bufio"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// /help reads the TinyFugue manual (tf-help in the tf-lib library, makehelp format: "&topic" header
// lines, then the body). The window's own help browser (Help menu) covers the client itself; a
// topic only the manual has is printed in the output, as tf does.

type helpData struct {
	loaded bool
	path   string
	topics map[string][]string
	order  []string
}

func parseHelpFile(path string) (map[string][]string, []string, bool) {
	topics := map[string][]string{}
	f, err := os.Open(path)
	if err != nil {
		return topics, nil, false
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<16), 1<<20)
	var heads, body, order []string
	flush := func() {
		for _, n := range heads {
			topics[n] = body
			order = append(order, n)
		}
		heads, body = nil, nil
	}
	inBody := false
	for sc.Scan() {
		l := sc.Text()
		if strings.HasPrefix(l, "&") {
			if inBody {
				flush()
				inBody = false
			}
			heads = append(heads, strings.ToLower(strings.TrimSpace(l[1:])))
			continue
		}
		inBody = true
		body = append(body, l)
	}
	flush()
	return topics, order, true
}

func (e *Engine) helpFile() *helpData {
	if e.help.loaded {
		return &e.help
	}
	e.help.loaded = true
	e.help.path = e.in.Var("TFHELP")
	if e.help.path == "" && e.libDir != "" {
		e.help.path = filepath.Join(e.libDir, "tf-help")
	}
	e.help.topics, e.help.order, _ = parseHelpFile(e.help.path)
	return &e.help
}

func helpLookup(topics map[string][]string, topic string) ([]string, bool) {
	for _, t := range []string{topic, "/" + topic, topic + "()", strings.TrimPrefix(topic, "/")} {
		if b, ok := topics[t]; ok {
			return b, true
		}
	}
	return nil, false
}

// showHelp is /help: the TinyFugue manual's topic in the output.
func (e *Engine) showHelp(topic string) {
	h := e.helpFile()
	topic = strings.ToLower(strings.TrimSpace(topic))
	if topic == "" {
		topic = "intro"
	}
	if len(h.topics) == 0 {
		e.echo("% Help file " + h.path + " not found (the tf-lib library is not installed: /fetch_libs).")
		return
	}
	body, ok := helpLookup(h.topics, topic)
	if !ok {
		var near []string
		for _, n := range h.order {
			if strings.HasPrefix(n, topic) || strings.HasPrefix(n, "/"+topic) {
				near = append(near, n)
			}
		}
		sort.Strings(near)
		if len(near) > 0 {
			e.echo("% Topics matching \"" + topic + "\": " + strings.Join(near, " "))
		} else {
			e.echo("% Help on subject " + topic + " not found.")
		}
		return
	}
	if strings.TrimPrefix(topic, "/") == "copyright" {
		// the help file is tf-lib's: its own notice, attached to that library
		e.echo("The tf-lib library is TinyFugue's standard library; its notice follows.")
		e.echo("")
	}
	for _, l := range body {
		e.echo(l)
	}
}

// Help implements tf.Output.
func (e *Engine) Help(topic string) { e.showHelp(topic) }
