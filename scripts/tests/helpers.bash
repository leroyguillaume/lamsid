isolate_git() {
	export GIT_CONFIG_GLOBAL="$BATS_FILE_TMPDIR/gitconfig" GIT_CONFIG_SYSTEM=/dev/null
}

# Commits the working tree on main, once per file: the tests start from a copy.
create_template() {
	local template="$BATS_FILE_TMPDIR/template"
	isolate_git
	git config --global user.name Test
	git config --global user.email test@example.org
	git config --global init.defaultBranch main
	mkdir -p "$template/clone"
	cd "$BATS_TEST_DIRNAME/../.." || return
	git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - | tar -xf - -C "$template/clone"
	cd "$template/clone" || return
	git init --quiet
	git add --all
	git commit --quiet --message initial
	git init --quiet --bare "$template/origin.git"
	git remote add origin ../origin.git
	git push --quiet --set-upstream origin main
}

# A clone on main, in step with its bare origin.
sandbox() {
	isolate_git
	cp -R "$BATS_FILE_TMPDIR/template/." "$BATS_TEST_TMPDIR"
	cd "$BATS_TEST_TMPDIR/clone" || return
}

release_app_on_origin() {
	git tag --annotate "v$1" --message "release $1"
	git push --quiet origin "v$1"
}

# Answers the script's question from a terminal, which it insists on.
answer() {
	local reply="$1"
	shift
	printf '%s\n' "$reply" | python3 -c '
import os, pty, sys
sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))' "$@"
}

chart_field() {
	sed -n "s/^$1: \"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" charts/lamsid/Chart.yaml
}
