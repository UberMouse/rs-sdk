#!/usr/bin/env bash
# Always 0: Claude Code takes exit 2 for "refuse", and bash itself exits with 2 on a broken script.
trap 'exit 0' EXIT
# PreToolUse (matcher `Bash`): refuses three commands, each with the right one to use instead.
#   a. a wait, while an earlier wait of the same agent still runs
#   b. a `tsc` outside the queue (conductor/tools/onetest.sh)
#   c. a `bun test` of more than two test files outside the queue
# It binds every session in this repo, a person's own too. So it refuses only what it is sure of: anything it cannot read
# (broken input, a missing tool, `case`, functions, an unknown variable) goes through. It never fails closed.
#
# The command is parsed, not searched: text in quotes, heredocs, comments and arguments is no command.
# A wait is `sleep` of WAIT_SECONDS or more, or a loop around `sleep` that lasts as long or has no known end. Trying again a
# counted number of times (`for i in 1 2 3; do git push && break; sleep 15; done`, RETRY_SECONDS of sleep at most) is ordinary work. A
# loop that never ends (`while true` without a way out) is a watcher and no wait, and so is what `&` leaves behind.
# Which waits run: PreToolUse says who asks (`session_id`, and `agent_id` in a subagent) and nothing about processes. So
# each wait let through leaves a record (length and hash of its command, never the text), and it counts only while it is seen waiting: a child of this Claude process with
# the same command in its arguments, started after the record, that has a `sleep` running now. One that has done its
# waiting and works on is no wait any more. Where two agents gave the same command at about the same time, that process
# may be either's, and nobody is refused.
#
# Test: .claude/hooks/bash-guard.selftest.sh

WAIT_SECONDS=30
RETRY_SECONDS=60
# No process of this hook, itself included, may compute for longer: killed at the limit it refuses nothing.
ulimit -St 2 2>/dev/null

# `cat`, not $(</dev/stdin): Claude Code gives a socket, which cannot be opened by that name.
in=$(cat)
case "$in" in *sleep* | *tsc* | *bun*test*) ;; *) exit 0 ;; esac
export LC_ALL=C

{
    IFS= read -r tool && IFS= read -r session && IFS= read -r agent && IFS= read -r cwd && IFS= read -r -d '' command
} < <(jq -r '[.tool_name, .session_id, .agent_id // "main", .cwd] + [.tool_input.command]
    | (.[:4] | map(tostring | gsub("\n"; " "))[]), (.[4] | strings)' <<<"$in" 2>/dev/null)
command=${command%$'\n'}
[[ $tool == Bash && -n $command && ${#command} -le 60000 ]] || exit 0
word='(^|[^A-Za-z0-9_.-])'
[[ $command =~ ${word}(sleep|tsc|test)($|[^A-Za-z0-9_-]) ]] || exit 0

# Prints what the command does, one line each, fields split by tabs: `tsc <dir> <project or file>...`, `tests <dir> <argument>...`,
# `wait`. A word's unknown parts ($x, $(...)) are \001, its unquoted * and ? are \002 and \003. Nothing at all when some
# part of it is not understood.
parse() {
    awk -v WAIT="$WAIT_SECONDS" -v RETRY="$RETRY_SECONDS" -f /dev/fd/3 <<<"$command" 3<<'AWK' 2>/dev/null
function fail() { bad = 1; p = L + 1 }
function base(w) { sub(/^.*\//, "", w); return w }
function unknown(w) { return index(w, "\001") > 0 }

# Frames hold the longest wait so far: of the finished commands (tot) and of the one being read (cur).
function open_frame(kind, count) { F++; kindOf[F] = kind; countOf[F] = count; tot[F] = 0; cur[F] = 0; out[F] = 0 }
function waits(sec) { if (sec > cur[F]) cur[F] = sec }
function finish() { if (cur[F] > tot[F]) tot[F] = cur[F]; cur[F] = 0 }
function close_frame(   t, k, n) {
    finish(); t = tot[F]; k = kindOf[F]; n = countOf[F]
    if (k == "for") t = (out[F] && t < WAIT && t * n <= RETRY) ? t : t * n
    else if (k == "while") t = t > 0 ? FOREVER : 0
    else if (k == "endless") t = (t > 0 && out[F]) ? FOREVER : 0
    else if (k == "read") t = 0
    F--; waits(t)
}
# The frame `done`, `fi` or `}` ends; anything else open there was not understood.
function end_frame(kinds) { if (F <= floor_ || index(kinds, " " kindOf[F] " ") == 0) { fail(); return } close_frame() }

function push(w) { W[D, ++N[D]] = w }
function end_word(   w) {
    if (!has) return
    w = cw; cw = ""; has = 0
    if (redirect == "heredoc") { HD[++hdN] = w; HDtab[hdN] = hdTabs; redirect = ""; quoted = 0; return }
    if (redirect != "") { redirect = ""; quoted = 0; return }
    push(w); Q[D, N[D]] = quoted; quoted = 0
}
function newline(   k, e, line, d) {
    p++
    for (k = 1; k <= hdN; k++) {
        d = HD[k]
        for (;;) {
            if (p > L) { fail(); return }
            e = index(substr(s, p), "\n"); if (!e) e = L - p + 2
            line = substr(s, p, e - 1); p += e
            if (HDtab[k]) sub(/^\t+/, "", line)
            if (line == d) break
        }
        # The newline after the delimiter ends the command that was read before the heredoc: it has ended already.
    }
    hdN = 0
}
# `$` outside single quotes, at p.
function dollar(   c, e, depth, name) {
    c = substr(s, p + 1, 1)
    if (c == "(") {
        if (substr(s, p + 2, 1) == "(") {
            depth = 0
            for (p++; p <= L; p++) {
                c = substr(s, p, 1)
                if (c == "(") depth++; else if (c == ")" && --depth == 0) { p++; cw = cw "\001"; return }
            }
            fail(); return
        }
        p += 2; nested(")"); cw = cw "\001"; return
    }
    if (c == "{") {
        depth = 0
        for (e = p + 1; e <= L; e++) {
            c = substr(s, e, 1)
            if (c == "\\") e++; else if (c == "{") depth++; else if (c == "}" && --depth == 0) break
        }
        if (e > L) { fail(); return }
        name = substr(s, p + 2, e - p - 2); p = e + 1
        cw = cw ((name ~ /^[A-Za-z_][A-Za-z0-9_]*$/ && (scope, name) in V) ? V[scope, name] : "\001"); return
    }
    if (match(substr(s, p + 1, 200), /^[A-Za-z_][A-Za-z0-9_]*/)) {
        name = substr(s, p + 1, RLENGTH); p += RLENGTH + 1
        cw = cw (((scope, name) in V) ? V[scope, name] : "\001"); return
    }
    if (c ~ /[0-9@*#?$!=^~+-]/) { cw = cw "\001"; p += 2; return }
    cw = cw "$"; p++
}
function backtick(   c) {
    for (p++; p <= L; p++) {
        c = substr(s, p, 1)
        if (c == "\\") p++; else if (c == "`") { p++; cw = cw "\001"; return }
    }
    fail()
}
function double_quote(   c, e) {
    p++
    while (p <= L) {
        if (match(substr(s, p, 4000), /["\\$`]/)) e = RSTART; else { cw = cw substr(s, p, 4000); p += 4000; continue }
        cw = cw substr(s, p, e - 1); p += e - 1; c = substr(s, p, 1)
        if (c == "\"") { p++; return }
        if (c == "\\") {
            c = substr(s, p + 1, 1); p += 2
            cw = cw (c == "\n" ? "" : c ~ /["\\$`]/ ? c : "\\" c)
        } else if (c == "$") dollar()
        else backtick()
    }
    fail()
}
# A list inside a word or in brackets: the word being read outside is kept.
function nested(closer,   w, h, q, r) {
    w = cw; h = has; q = quoted; r = redirect; cw = ""; has = 0; quoted = 0; redirect = ""
    list(closer)
    cw = w; has = h; quoted = q; redirect = r
}
# Commands up to `closer` ("" for the end of the text), as a subshell: what it does to the folder stays inside.
function list(closer,   c, two, e, dir0, floor0, done_) {
    if (++depth_ > 40) { fail(); return }
    seqCount = 0
    D++; N[D] = 0; dir0 = dir; floor0 = floor_; open_frame("list", 0); floor_ = F
    while (p <= L && !bad) {
        c = substr(s, p, 1)
        if (N[D] && W[D, 1] == "[[" && !Q[D, 1] && c ~ /[()<>&|\n;]/ && !(W[D, N[D]] == "]]" || cw == "]]")) {
            end_word(); p++; continue
        }
        if (c ~ /[ \t\r]/) { end_word(); p++ }
        else if (c == "\\") { if (substr(s, p + 1, 1) != "\n") { cw = cw substr(s, p + 1, 1); has = 1; quoted = 1 } p += 2 }
        else if (c == "\n") { end_word(); end_command("\n"); newline() }
        else if (c == "#" && !has) { e = index(substr(s, p), "\n"); p = e ? p + e - 1 : L + 1 }
        else if (c == ";") { end_word(); end_command(";"); if (substr(s, p + 1, 1) ~ /[;&|]/) fail(); p++ }
        else if (c == "&") {
            two = substr(s, p + 1, 1); end_word()
            if (two == ">") { p += 2; if (substr(s, p, 1) == ">") p++; redirect = "file" }
            else if (two == "&") { end_command("&&"); p += 2 }
            else { end_command("&"); p++; if (two ~ /[|!]/) p++ }
        }
        else if (c == "|") { end_word(); end_command("|"); p += substr(s, p + 1, 1) ~ /[|&]/ ? 2 : 1 }
        else if (c == "(") {
            if (has) {
                if (cw !~ /^[A-Za-z_][A-Za-z0-9_]*\+?=$/) { fail(); break }
                p++; array(); cw = cw "\001"; continue
            }
            if (substr(s, p + 1, 1) == "(" && (!N[D] || W[D, 1] ~ /^(for|if|while|until)$/)) {
                e = index(substr(s, p), "))"); if (!e) { fail(); break }
                push("((" substr(s, p + 2, e - 3)); Q[D, N[D]] = 1; p += e + 1; continue
            }
            for (e = 1; e <= N[D]; e++) if (W[D, e] !~ /^(!|time|if|then|else|elif|do|while|until|\{)$/) { fail(); break }
            if (bad) break
            end_command("("); p++; nested(")")
        }
        else if (c == ")") {
            if (closer != ")") { fail(); break }
            end_word(); end_command(")"); p++; done_ = 1; break
        }
        else if (c == "<" || c == ">") {
            if (has && cw !~ /^[0-9]+$/) end_word(); else { cw = ""; has = 0 }
            two = substr(s, p + 1, 1)
            if (two == "(") { p += 2; nested(")"); cw = cw "\001"; has = 1 }
            else if (substr(s, p, 3) == "<<<") { p += 3; redirect = "file" }
            else if (c == "<" && two == "<") { p += 2; hdTabs = 0; if (substr(s, p, 1) == "-") { hdTabs = 1; p++ } redirect = "heredoc" }
            else { p += two ~ /[<>&|]/ ? 2 : 1; redirect = "file"; if (two == "&" && substr(s, p, 1) == "-") { p++; redirect = "" } }
        }
        else if (c == "'") {
            e = index(substr(s, p + 1), "'"); if (!e) { fail(); break }
            cw = cw substr(s, p + 1, e - 1); p += e + 1; has = 1; quoted = 1
        }
        else if (c == "\"") { has = 1; quoted = 1; double_quote() }
        else if (c == "$") {
            has = 1; two = substr(s, p + 1, 1)
            if (two == "'") {
                for (p += 2; p <= L; p++) { c = substr(s, p, 1); if (c == "\\") { cw = cw "\001"; p++ } else if (c == "'") break; else cw = cw c }
                if (p > L) { fail(); break }
                p++; quoted = 1
            } else if (two == "\"") { p++; quoted = 1; double_quote() } else dollar()
        }
        else if (c == "`") { has = 1; backtick() }
        else if (c == "*") { cw = cw "\002"; has = 1; p++ }
        else if (c == "?") { cw = cw "\003"; has = 1; p++ }
        else {
            match(substr(s, p, 400), /^[^ \t\r\n\\;&|()<>'"$`*?]+/)
            cw = cw substr(s, p, RLENGTH); has = 1; p += RLENGTH
        }
    }
    if (!bad && !done_) { if (closer != "") fail(); else { end_word(); end_command("") } }
    if (!bad && (F != floor_ || hdN && closer == "")) fail()
    if (!bad) close_frame()
    floor_ = floor0; dir = dir0; D--; depth_--
}
# a=( ... ): only words, nothing in it runs but $( ).
function array(   w, h, q) {
    w = cw; cw = ""; has = 0; q = quoted
    D++; N[D] = 0
    while (p <= L && !bad) {
        h = substr(s, p, 1)
        if (h == ")") { p++; D--; cw = w; has = 1; quoted = q; return }
        if (h == "'") { h = index(substr(s, p + 1), "'"); if (!h) break; p += h + 1 }
        else if (h == "\"") double_quote()
        else if (h == "$") dollar()
        else if (h == "`") backtick()
        else if (h == "\\") p += 2
        else if (h == "(") break
        else p++
    }
    fail()
}

function end_command(term,   n, i) {
    n = N[D]; N[D] = 0
    # `a && b &`: all of it goes to the background, and nobody waits for it.
    if (n) { for (i = 1; i <= 4; i++) W[D, n + i] = ""; command_(n) }
    if (term == "&") cur[F] = 0
    else if (term == ";" || term == "\n") finish()
}
function command_(n,   i, j, w, k, c, name) {
    for (i = 1; i <= n; i++) {
        w = W[D, i]
        if (Q[D, i]) break
        if (w == "if") open_frame("block", 0)
        else if (w == "{") open_frame("block", 0)
        else if (w == "while" || w == "until") {
            k = "while"
            if (w == "while" && i < n && (W[D, i + 1] ~ /^(true|:|sleep)$/ || W[D, i + 1] W[D, i + 2] ~ /^(\(\(1|\[1)$/)) k = "endless"
            else if (w == "until" && W[D, i + 1] == "false") k = "endless"
            for (j = i + 1; j <= n; j++) if (W[D, j] == "read") k = "read"; else if (W[D, j] !~ /=/) break
            open_frame(k, 0)
        }
        else if (w == "for" || w == "select") {
            c = 0; name = W[D, i + 1]
            if (name ~ /^\(\(/) { if (match(name, /<=? *[0-9]+/)) { c = substr(name, RSTART, RLENGTH); gsub(/[^0-9]/, "", c) } }
            else {
                delete V[scope, name]
                for (j = i + 3; j <= n; j++) c += times(W[D, j], Q[D, j])
                if (seqCount && n == i + 3 && unknown(W[D, n])) c = seqCount
            }
            seqCount = 0; open_frame("for", c + 0); return
        }
        else if (w == "done") { end_frame(" for while endless read "); return }
        else if (w == "fi" || w == "}") { end_frame(" block "); return }
        else if (w == "case" || w == "esac" || w == "function" || w == "repeat" || w == "alias" || w == "foreach") { fail(); return }
        else if (w !~ /^(then|else|elif|do|!|time|coproc|always)$/) break
    }
    seqCount = 0
    # assignments before a command, or alone
    for (j = i; j <= n && W[D, j] ~ /^[A-Za-z_][A-Za-z0-9_]*\+?=/; j++) ;
    if (j > n) { for (; i <= n; i++) assign(W[D, i]); return }
    run(j, n)
}
function assign(w,   e, name) {
    e = index(w, "="); name = substr(w, 1, e - 1)
    if (name ~ /\+$/) { sub(/\+$/, "", name); delete V[scope, name] }
    else if (w ~ /[\001\002\003]/) delete V[scope, name]
    else V[scope, name] = substr(w, e + 1)
}
# How many times a `for` goes round for this word.
function times(w, q,   a) {
    if (unknown(w) || w ~ /[\002\003]/) return 0
    if (!q && match(w, /^\{[0-9]+\.\.[0-9]+\}$/)) { split(substr(w, 2, length(w) - 2), a, /\.\./); return a[2] - a[1] + 1 }
    return 1
}
function seconds(w) {
    if (w !~ /^[0-9]*\.?[0-9]+[smhd]?$/ && w !~ /^[0-9]+\.?[smhd]?$/) return 0
    return (w + 0) * (w ~ /m$/ ? 60 : w ~ /h$/ ? 3600 : w ~ /d$/ ? 86400 : 1)
}
# A command from its text: `bash -c`, with variables and a folder of its own, or `eval` (same variables).
function code(text, own,   s0, p0, L0, scope0, hd0) {
    if (hdN) { fail(); return }
    s0 = s; p0 = p; L0 = L; scope0 = scope
    s = text; p = 1; L = length(s); if (own) { scope = ++scopes; V[scope, "HOME"] = ENVIRON["HOME"] }
    nested("")
    s = s0; L = L0; scope = scope0; if (!bad) p = p0; else p = L + 1
}
function limit(t, cap) { return cap > 0 && t > cap ? cap : t }
function run(i, n,   w, b, j, c, cap, detached, at, t) {
    dir1 = dir; at = dir
    for (; i <= n; i++) {
        w = W[D, i]; b = base(w)
        if (unknown(w)) return
        if (b == "nohup" || b == "exec" || b == "builtin" || b == "noglob" || b == "nocorrect" || b == "chronic") { continue }
        if (b == "command") { if (W[D, i + 1] ~ /^-/) return; continue }
        if (b == "time") { while (W[D, i + 1] ~ /^-/) { i++; if (W[D, i] ~ /^-[fo]$/) i++ } continue }
        if (b == "nice") { while (W[D, i + 1] ~ /^-/) { i++; if (W[D, i] ~ /^(-n|--adjustment)$/) i++ } continue }
        if (b == "ionice") { while (W[D, i + 1] ~ /^-/) { i++; if (W[D, i] ~ /^-[cn]$/) i++ } continue }
        if (b == "stdbuf") { while (W[D, i + 1] ~ /^-/) { i++; if (W[D, i] ~ /^-[ioe]$/) i++ } continue }
        if (b == "setsid") { while (W[D, i + 1] ~ /^-/) { i++; if (W[D, i] ~ /^-[cw]*f|--fork/) detached = 1 } continue }
        if (b == "timeout") {
            while (W[D, i + 1] ~ /^-/) { i++; if (W[D, i] ~ /^(-k|-s|--signal|--kill-after)$/) i++ }
            c = seconds(W[D, ++i]); if (c > 0 && (!cap || c < cap)) cap = c
            continue
        }
        if (b == "env") {
            while (W[D, i + 1] ~ /^-/ || W[D, i + 1] ~ /^[A-Za-z_][A-Za-z0-9_]*=/) {
                i++; if (W[D, i] ~ /^-u$/) i++; else if (W[D, i] ~ /^-[^i0]/ && W[D, i] !~ /^(--unset=|-u|--ignore)/) return
            }
            continue
        }
        if (b == "direnv") { if (W[D, i + 1] != "exec") return; i += 2; continue }
        if (b == "kx-build-slot" || b == "systemd-run") {
            for (j = i + 1; j <= n && W[D, j] != "--"; j++) ;
            if (j > n) return
            i = j; continue
        }
        break
    }
    if (i > n) return
    if (b == "sleep") {
        t = 0; for (j = i + 1; j <= n; j++) t += seconds(W[D, j])
        if (!detached) waits(limit(t, cap)); return
    }
    if (b == "break" || b == "exit" || b == "return") { for (j = F; j > 0 && kindOf[j] != "list"; j--) out[j] = 1; return }
    if (b == "seq") { seqCount = 0; if (n - i <= 2 && W[D, n] ~ /^[0-9]+$/) seqCount = n - i == 2 ? W[D, n] - W[D, i + 1] + 1 : W[D, n] + 0; return }
    if (b == "export" || b == "local" || b == "typeset" || b == "declare" || b == "readonly") {
        for (j = i + 1; j <= n; j++) if (W[D, j] ~ /^[A-Za-z_][A-Za-z0-9_]*=/) assign(W[D, j])
        return
    }
    if (b == "read" || b == "unset") { for (j = i + 1; j <= n; j++) delete V[scope, W[D, j]]; return }
    if (b == "cd" || b == "pushd") { enter(i, n); return }
    if (b == "popd") { dir = "?"; return }
    if (b == "eval") {
        t = ""; for (j = i + 1; j <= n; j++) t = t (j > i + 1 ? " " : "") W[D, j]
        inner(t, 0, cap, detached); return
    }
    if (b ~ /^(bash|sh|zsh|dash)$/) {
        for (j = i + 1; j <= n && W[D, j] ~ /^[-+]/; j++) {
            if (W[D, j] ~ /^-[a-z]*c$/) { if (j < n) inner(W[D, j + 1], 1, cap, detached); return }
            if (W[D, j] ~ /^[-+]o$/) j++
        }
        return
    }
    if (b == "tsc") { compile(i, n); return }
    if (b == "bunx" || b == "npx") { package(i, n); return }
    if (b == "npm" || b == "pnpm") { if (W[D, i + 1] ~ /^(exec|x|dlx)$/) package(i + 1, n); return }
    if (b == "node") { for (j = i + 1; j <= n && W[D, j] ~ /^-/; j++) ; if (W[D, j] ~ /(^|\/)tsc(\.js)?$/ && j <= n) compile(j, n); return }
    if (b == "bun") {
        for (j = i + 1; j <= n && W[D, j] ~ /^-/; j++) {
            if (W[D, j] ~ /^--cwd=/) { at = join_(dir, substr(W[D, j], 7)) }
            else if (W[D, j] == "--cwd") at = join_(dir, W[D, ++j])
            else if (W[D, j] ~ /^(-r|--preload|-c|--config|--env-file)$/) j++
            else if (W[D, j] !~ /^(--(bun|smol|silent|hot|watch|no-install)|-b|-i|--[a-z-]+=.*)$/) return
        }
        dir1 = at; w = W[D, j]
        if (j > n) return
        if (w == "run") { for (j++; j <= n && W[D, j] ~ /^(--bun|-b|--silent|--smol)$/; j++) ; if (j <= n && base(W[D, j]) == "tsc") compile(j, n); return }
        if (w == "x") { package(j, n); return }
        if (w == "test") { tests(j, n); return }
        if (w ~ /(^|\/)tsc$/) compile(j, n)
    }
}
function inner(text, own, cap, detached,   t) {
    if (unknown(text) && text !~ /[ \n]/) return
    gsub(/\002/, "*", text); gsub(/\003/, "?", text)
    t = cur[F]; cur[F] = 0; code(text, own)
    if (bad) return
    cur[F] = detached ? 0 : limit(cur[F], cap); if (t > cur[F]) cur[F] = t
}
function package(i, n,   j) {
    for (j = i + 1; j <= n && W[D, j] ~ /^-/; j++) if (W[D, j] ~ /^(-p|--package)$/) j++
    if (j <= n && W[D, j] == "tsc") compile(j, n)
}
function join_(from, to) {
    if (to ~ /[\001\002\003]/) return "?"
    if (to == "" || to == "~") return ENVIRON["HOME"]
    if (to ~ /^~\//) return ENVIRON["HOME"] substr(to, 2)
    if (to ~ /^[-~+]/) return "?"
    if (to ~ /^\//) return to
    return from == "?" ? "?" : (from == "" ? "." : from) "/" to
}
function enter(i, n,   j) {
    for (j = i + 1; j <= n && W[D, j] ~ /^(-[PLq]+|--)$/; j++) ;
    dir = n > j ? "?" : join_(dir, j > n ? "" : W[D, j])
}
function say(line) { if (line !~ /\n/) found = found line "\n" }
# What it checks, after its folder: the project, or the files, each where it lies. An unknown one, and it is not judged.
function compile(i, n,   j, w, project, build, line) {
    for (j = i + 1; j <= n; j++) {
        w = W[D, j]
        if (w ~ /^(-v|--version|-h|--help|--all|--init|--showConfig)$/) return
        if (w ~ /^(-p|--project)$/) { project = place(W[D, ++j]); if (project == "?") return; continue }
        if (w ~ /^(-b|--build)$/) { build = 1; continue }
        if (w ~ /^--?(t|target|m|module|moduleResolution|types|typeRoots|lib|jsx|outDir|outFile|rootDir|baseUrl|declarationDir|tsBuildInfoFile)$/) { j++; continue }
        if (w ~ /^-/ && !unknown(w)) continue
        if (!build && !unknown(w) && w !~ /\.[cm]?[jt]sx?$/) continue
        w = place(w); if (w == "?") return
        line = line "\t" w
    }
    if (project != "") line = "\t" project
    say("tsc\t" (dir1 == "" ? "." : dir1) line)
}
# A path from the folder of the command; of a pattern, the folder it begins in.
function place(w) {
    if (w == "" || w ~ /\t/) return "?"
    if (w !~ /\001/ && match(w, /[\002\003]/)) { w = substr(w, 1, RSTART - 1); sub(/[^\/]*$/, "", w); if (w == "") w = "." }
    return join_(dir1, w)
}
function tests(i, n,   j, w, line) {
    line = ""
    for (j = i + 1; j <= n; j++) {
        w = W[D, j]
        if (w ~ /^--cwd=/) { dir1 = join_(dir, substr(w, 7)); continue }
        if (w == "--cwd") { dir1 = join_(dir, W[D, ++j]); continue }
        if (w ~ /^(-h|--help|--changed|--shard|--path-ignore-patterns|--test-worker)(=|$)/ || w ~ /\t/) return
        if (w ~ /^--?[a-z-]+=/) continue
        if (w ~ /^(--(coverage|only|todo|watch|hot|bail|update-snapshots|randomize|smol|silent|dots|only-failures|pass-with-no-tests|concurrent|isolate|parallel)|-u|--)$/) continue
        # any other option: the next word may be its value
        if (w ~ /^-/) { j++; continue }
        line = line "\t" (w == "" ? "\001" : w)
    }
    say("tests\t" (dir1 == "" ? "." : dir1) line)
}
BEGIN { FOREVER = 1000000000; RS = "\004" }
{ s = s $0 }
END {
    sub(/\n$/, "", s)
    if (s ~ /[\001-\003]/) exit
    p = 1; L = length(s); F = 1; kindOf[1] = "top"; V[scope, "HOME"] = ENVIRON["HOME"]
    list("")
    if (bad) exit
    finish(); printf "%s", found
    if (tot[1] >= WAIT) print "wait"
}
AWK
}

refuse() {
    jq -nc --arg reason "$1" \
        '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $reason}}' 2>/dev/null
    exit 0
}

# The folder a command runs in, in $at; fails when unknown, or outside a checkout of this repo, where the queue is not.
in_repo() {
    local up
    case "$1" in '?'*) return 1 ;; /*) at=$1 ;; *) at=$cwd/$1 ;; esac
    at=$(cd "$at" 2>/dev/null && pwd -P) || return 1
    up=$at
    while [[ -n $up ]]; do
        [[ -f $up/conductor/tools/onetest.sh ]] && return 0
        up=${up%/*}
    done
    return 1
}

# One of these paths lies in a checkout too; true without any.
any_in_repo() {
    local path tried=0
    [[ $# -gt 0 ]] || return 0
    for path in "$@"; do
        ((++tried <= 20)) || return 1
        [[ $path == /* ]] || path=$cwd/$path
        [[ -d $path ]] || path=${path%/*}
        in_repo "$path/" && return 0
    done
    return 1
}

test_name='[._](test|spec)\.[cm]?[jt]sx?$'
# More than two test files, for sure? Bun runs each file whose path holds one of the words; `./x` and `/x` are paths.
# An unknown word counts as none, so this is the least it runs.
many_tests() {
    local word file path filters=() matches=() patterns=() steps=0
    local -A seen=()
    for word in "$@"; do
        ((SECONDS < 2)) || return 1
        case "$word" in
            *$'\001'*) continue ;;
            # Matched against the names git knows, never by walking the disk; one that leaves the folder counts none.
            *[$'\002\003']*)
                word=${word#"$at/"}; word=${word#./}
                [[ $word != /* && $word != *..* ]] || continue
                word=$(sed 's/[][\.^$+(){}|]/\\&/g; s/\x02/[^\/]*/g; s/\x03/[^\/]/g' <<<"$word")
                patterns+=("^$word\$"); continue ;;
            *'{'*,*'}'*)
                # {a,b} once: the files it names
                path=${word#*\{}; file=${path#*\}}; path=${path%%\}*}
                IFS=, read -r -a matches <<<"$path"
                for path in "${matches[@]}"; do
                    path=${word%%\{*}$path$file
                    [[ $path =~ $test_name && -f $at/$path ]] && seen[$path]=1
                done
                continue ;;
        esac
        path=$word
        [[ $path == /* ]] || path=$at/${path#./}
        if [[ -f $path ]]; then [[ $path =~ $test_name ]] && seen[${path#"$at/"}]=1; continue; fi
        case "$word" in
            /* | ./* | ../*) [[ -d $path && $path == "$at"/* ]] || continue
                path=${path#"$at/"}; filters+=("/${path%/}/") ;;
            *) filters+=("$word") ;;
        esac
    done
    ((${#seen[@]} > 2)) && return 0
    # No word at all: everything under the folder.
    if ((${#filters[@]} + ${#patterns[@]} == 0)); then [[ $# -eq 0 ]] || return 1; filters=(''); fi
    while IFS= read -r file; do
        ((steps += ${#filters[@]} + ${#patterns[@]}, steps < 100000 && SECONDS < 2)) || return 1
        for word in "${patterns[@]}"; do
            [[ $file =~ $word && $file =~ $test_name && -f $at/$file ]] && seen[$file]=1
        done
        for word in "${filters[@]}"; do
            if [[ $word == /* ]]; then [[ /$file == "$word"* ]] || continue; else [[ $file == *"$word"* ]] || continue; fi
            [[ $file =~ $test_name && -f $at/$file ]] && seen[$file]=1
            break
        done
        ((${#seen[@]} > 2)) && return 0
    done < <(git -C "$at" ls-files -- '*[._]test.*' '*[._]spec.*' 2>/dev/null)
    return 1
}

waiting=''
while IFS=$'\t' read -r -a found; do
    ((SECONDS < 3)) || exit 0
    case "${found[0]}" in
        tsc)
            in_repo "${found[1]}" && any_in_repo "${found[@]:2}" && refuse 'Type checks go through the machine-wide queue: run `conductor/tools/onetest.sh typecheck bun conductor/tools/typecheck.ts` from the root of the checkout. For a project that one does not cover, put your command behind `conductor/tools/onetest.sh typecheck`.' ;;
        tests)
            in_repo "${found[1]}" && many_tests "${found[@]:2}" &&
                refuse 'More than two test files in one run go through the machine-wide queue: run `conductor/tools/onetest.sh <label> bun test <files>` from the root of the checkout, without a timeout around it. To check a whole change, commit it and run `bun conductor/tools/check.ts <commit>`.' ;;
        wait) waiting=1 ;;
    esac
done < <(parse)
[[ -n $waiting ]] || exit 0

# --- a. one wait at a time ---
[[ $session =~ ^[A-Za-z0-9_-]+$ && $agent =~ ^[A-Za-z0-9_-]+$ && -r /proc/uptime ]] || exit 0
claude=${CLAUDE_PID:-$PPID}
[[ $claude =~ ^[0-9]+$ && -d /proc/$claude ]] || exit 0
records=${RS_BASH_GUARD_DIR:-${XDG_RUNTIME_DIR:-/tmp}/rs-bash-guard-$UID}
{ mkdir -p -m 700 "$records" && [[ -O $records && ! -L $records ]]; } 2>/dev/null || exit 0

# Hundredths of a second since boot, the clock of a process's start time in /proc/<pid>/stat.
clock() { local up _; read -r up _ </proc/uptime; now=$((10#${up/./})); }
clock
# Claude Code quotes the command again to pass it to the shell, so compare both without quotes, backslashes and blanks.
plain() { tr -d '\000-\040\047"\\'; }
mine=$(plain <<<"$command" 2>/dev/null)
[[ -n $mine ]] || exit 0
hash_of() { local sum; sum=$(printf '%s' "$1" | sha256sum 2>/dev/null) && [[ -n $sum ]] && printf '%s %s' "${#1}" "${sum%% *}"; }
mine=$(hash_of "$mine") || exit 0

# This Claude's shells that run the command with the record $1, in $shells. The shell gets `... && eval '<command>' <
# /dev/null && pwd -P ...`, so the length says where the command begins.
shells_of() {
    local files=() pid text
    for pid in $(cat "/proc/$claude/task/"*/children); do files+=("/proc/$pid/cmdline"); done
    shells=()
    [[ ${#files[@]} -eq 0 ]] || while read -r pid text; do
        [[ $(hash_of "$text") == "$1" ]] && shells+=("$pid")
    done < <(awk -v size="${1%% *}" 'BEGIN { RS = "\001"; tail = "</dev/null&&pwd-P" }
        { gsub(/[\000-\040\047"\\]/, ""); end = 0
          while (i = index(substr($0, end + 1), tail)) end += i
          if (end > size + 4 && substr($0, end - size - 4, 4) == "eval") { split(FILENAME, part, "/"); print part[3], substr($0, end - size, size) } }' "${files[@]}")
} 2>/dev/null
# Does the shell $1 sleep now, itself or in a subshell, `bash -c` or `timeout` of its own? Not in a script it runs.
sleeps() {
    local pid name args
    for pid in $(<"/proc/$1/task/$1/children"); do
        name=$(<"/proc/$pid/comm")
        case "$name" in
            sleep) return 0 ;;
            timeout | nice) ;;
            bash | sh | zsh | dash) mapfile -d '' -t -n 2 args <"/proc/$pid/cmdline"; [[ ${args[1]} == -* ]] || continue ;;
            *) continue ;;
        esac
        [[ $2 -gt 5 ]] || ! sleeps "$pid" $(($2 + 1)) || return 0
    done
    return 1
} 2>/dev/null
# Is the wait recorded in file $1 still running, and surely this agent's?
runs() {
    local at=${1##*.} text try pid start stat other when
    [[ $at =~ ^[0-9]+$ ]] && text=$(<"$1") || return 1
    # Looked at more than once: a loop does not sleep all the time, and a wait of the same message begins some tenths of a
    # second after its record. So this can take a second and a half, before a wait of half a minute or more.
    for ((try = 0; try < 4 || now - at < 150; try++)); do
        ((try == 0)) || sleep 0.08
        ((SECONDS < 3)) || return 1
        clock
        shells_of "$text"
        [[ ${#shells[@]} -gt 0 || $((now - at)) -lt 150 ]] || return 1
        for pid in "${shells[@]}"; do
            read -r stat <"/proc/$pid/stat" || continue
            # shellcheck disable=SC2206
            stat=(${stat##*) }); start=${stat[19]}
            # Begun before the record, or so long after it that it is another one: not from this record.
            ((start >= at - 5 && start <= at + 6000)) || continue
            for other in "$records/$claude."*; do
                [[ -f $other && ${other%.*} != "${1%.*}" ]] || continue
                when=${other##*.}
                ((when >= at - 6000 && when <= start + 5)) || continue
                [[ $(<"$other") != "$text" ]] || return 1
            done
            alive=1
            sleeps "$pid" 0 && return 0
        done
    done
    return 1
} 2>/dev/null

shopt -s nullglob
old=()
for file in "$records/$claude.$session.$agent."*; do
    alive=''
    if runs "$file"; then
        refuse 'An earlier wait of yours was still running when this one was asked for, and one at a time is enough. Nothing of this command has run: run its work again without the wait, and let the earlier wait report, or stop it (TaskStop) and wait for both things in one loop with a time limit.'
    fi
    # Its process has ended, or never came. A young one may still be behind a permission question.
    [[ -n $alive || $((now - ${file##*.})) -lt 6000 ]] || old+=("$file")
done 2>/dev/null
# Records of Claude processes that are gone.
for file in "$records"/*; do
    pid=${file##*/}; pid=${pid%%.*}
    [[ -d /proc/$pid ]] || old+=("$file")
done 2>/dev/null
[[ ${#old[@]} -eq 0 ]] || rm -f "${old[@]}" 2>/dev/null
clock
(umask 077 && printf '%s' "$mine" >"$records/$claude.$session.$agent.$now") 2>/dev/null
exit 0
