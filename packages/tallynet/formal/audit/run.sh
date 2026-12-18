#!/bin/bash
# Independent audit of the recovery and payee-decides rules (see ../findings/recovery.md § Independent audit).
# Writes one .cfg per run here, model-checks each with TLC (state files on local disk), prints one line per run.
# Usage: ./run.sh [name...]   (no names = all runs; two6* take the full 15-minute limit and do not finish)
set -u
cd "$(dirname "$0")"
JAR=${TLA2TOOLS:-$HOME/bin/tla2tools.jar}
mk() { # name N Ring Voters Byz Need Carry GlobalView Pivotal Recover invariants
	printf 'CONSTANTS\n N = %s\n Ring = %s\n Voters = %s\n Byz = %s\n Need = %s\n Carry = %s\n GlobalView = %s\n Pivotal = %s\n Recover = %s\nSPECIFICATION Spec\nINVARIANTS %s\n' \
		"$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9" "${10}" "${11}" > "$1.cfg"
}
T=TRUE; F=FALSE
# name         N Ring Voters    Byz     Need Carry Global Pivotal Recover invariants
mk base4       4 $F "{1,2,3}" "{3}"   2 $T $F $F $T NeverStuckShort
mk nocarry4    4 $F "{1,2,3}" "{3}"   2 $F $F $F $T NeverStuckShort
mk pivotal4    4 $F "{1,2,3}" "{3}"   2 $T $F $T $T NeverStuckShort
mk ring4       4 $T "{1,2,3}" "{3}"   2 $T $F $F $T NeverStuckShort
mk ringorig4   4 $T "{1,2,3}" "{1}"   2 $T $F $F $T NeverStuckShort
mk paid4       4 $F "{1,2,3}" "{3}"   2 $T $F $F $T PaidArrives
mk collude4    4 $F "{1,2,3}" "{1,3}" 2 $T $F $F $T NeverStuckShort
mk two5        5 $F "{1,2,4}" "{2,4}" 2 $T $F $F $T NeverStuckShort
mk two5global  5 $F "{1,2,4}" "{2,4}" 2 $T $T $F $T NeverStuckShort
mk two6        6 $F "{1,2,5}" "{2,5}" 2 $T $F $F $T NeverStuckShort
mk two6global  6 $F "{1,2,5}" "{2,5}" 2 $T $T $F $T NeverStuckShort
mk payee4      4 $F "{4}"     "{4}"   1 $T $F $F $T NeverStuckShort
mk payee5col   5 $F "{5}"     "{3,5}" 1 $T $F $F $T NeverStuckShort
mk payeepaid5  5 $F "{5}"     "{2,4}" 1 $T $F $F $T "NeverStuckShort PaidArrives"
mk payeering4  4 $T "{1}"     "{1,3}" 1 $T $F $F $T NeverStuckShort
# probes: must be VIOLATED (two good chits really get reversed; someone really can be short)
mk probe-base4     4 $F "{1,2,3}" "{3}"   2 $T $F $F $T PNoRev2
mk probe-short4    4 $F "{1,2,3}" "{3}"   2 $T $F $F $T PNoShort
mk probe-ring4     4 $T "{1,2,3}" "{3}"   2 $T $F $F $T PNoRev2
mk probe-collude4  4 $F "{1,2,3}" "{1,3}" 2 $T $F $F $T PNoRev2
mk probe-two5      5 $F "{1,2,4}" "{2,4}" 2 $T $F $F $T PNoRev2
mk probe-payee4    4 $F "{4}"     "{4}"   1 $T $F $F $T PNoRev2
mk probe-payee5col 5 $F "{5}"     "{3,5}" 1 $T $F $F $T PNoRev2
run() {
	local m=/var/tmp/tlc/audit-$1
	nice timeout 900 java -XX:+UseParallelGC -Xmx2g -cp "$JAR" tlc2.TLC -workers 2 -deadlock -noGenerateSpecTE \
		-metadir "$m" -config "$1.cfg" AuditRecovery.tla > "/var/tmp/tlc/audit-$1.out" 2>&1
	echo "$1 (exit $?): $(grep -E 'is violated|No error' "/var/tmp/tlc/audit-$1.out" | head -1) | $(grep -E 'distinct states found' "/var/tmp/tlc/audit-$1.out" | tail -1)"
	rm -rf "$m"
}
if [ $# -eq 0 ]; then set -- $(ls *.cfg | sed 's/\.cfg$//' | grep -v '^two6'); fi
for r in "$@"; do run "$r"; done
