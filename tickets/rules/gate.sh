#!/bin/sh
# tess gate-command (tickets/rules/taleus.md): full build + lint before a ticket moves into review or complete.
# Tests run inside each agent's own work; the build catches type errors the test runner does not (ts-jest
# transpiles only), e.g. an exhaustive switch missing a new union member.
case "$TESS_TICKET_TO_STAGE" in
	review|complete)
		yarn build && yarn lint
		;;
esac
