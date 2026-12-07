#!/usr/bin/env python3
"""Validate one actual instrumentation phase; never infer a pass from missing logs."""
import argparse
import re
import subprocess
import sys
from pathlib import Path

PACK = 'bushmesh-vic-high-country-vector-v2-carto-v1'
VIEWPORTS = {'dense': 'High Country Holiday Park', 'sparse': 'King Hut - Alpine NP'}


def verify(phase, root):
    errors = []

    def require(condition, gate):
        if not condition:
            errors.append(gate)

    log_path = root / f'logcat-{phase}.txt'
    raw = log_path.read_text()
    result = (root / f'instrumentation-{phase}.txt').read_text()
    messages = [line.split('BushMeshVectorTest: ', 1)[1] for line in raw.splitlines()
                if 'BushMeshVectorTest: ' in line]
    require(bool(re.search(r'^\s*OK \(1 test\)\s*$', result, re.M))
            and 'FAILURES!!!' not in result and 'INSTRUMENTATION_FAILED' not in result,
            'instrumentation success')
    require('SDK_INITIALISED_NETWORK_GUARD_INSTALLED' in raw, 'network guard installed')
    require('REMOTE_MAP_REQUEST_BLOCKED' not in raw, 'zero unexpected external requests')
    require('pack=openmaptiles' in raw, 'OpenMapTiles rendered')
    handles = re.findall(r'BushMeshVectorLease: ACQUIRE handle=([^\s]+) pack='
                         + re.escape(PACK) + r'\s*$', raw, re.M)
    require(bool(handles), 'exact corrected package acquired')
    for handle in handles:
        for event in ('CANONICAL_LEASE_PINNED', 'CANONICAL_LEASE_CLOSED'):
            require(bool(re.search(r'BushMeshVectorLease: ' + event + r' handle='
                                   + re.escape(handle) + r'\s*$', raw, re.M)),
                    f'corrected package {event} {handle}')

    cases = ('tippecanoe', 'tippecanoe-night', 'planetiler-offline', 'planetiler-night') if phase == 'offline' else ('tippecanoe', 'planetiler-online')
    if phase == 'offline':
        require('VECTOR_FEASIBILITY_INSTRUMENTATION_PASS cycles=50' in messages, 'offline completion')
        require(sum(line.startswith('VECTOR_LIFECYCLE ') for line in messages) == 50, 'exactly 50 lifecycle cycles')
    for case in cases:
        for kind in ('labels', 'sprites'):
            prefix = f'VISIBLE_SYMBOL_PROOF {case} '
            pattern = re.escape(prefix) + r'instance=[1-9][0-9]* kind=' + kind + r' changed=(\d+) restoredDiff=(\d+)'
            rows = [re.fullmatch(pattern, line) for line in messages]
            valid = [m for m in rows if m]
            require(len(valid) == 1 and int(valid[0][1]) >= 20 and int(valid[0][2]) < int(valid[0][1]),
                    f'{case} {kind} visible pixels and restoration')
        if not case.startswith('planetiler-'):
            continue
        for viewport, expected in VIEWPORTS.items():
            for part in ('icon', 'text'):
                prefix = f'CAMP_PIXEL_PROOF name={case} viewport={viewport} part={part} expected={expected} '
                pattern = re.escape(prefix) + r'textureChanged=(\d+) sdkChanged=(\d+) textureRestored=(\d+) sdkRestored=(\d+)'
                rows = [re.fullmatch(pattern, line) for line in messages]
                valid = [m for m in rows if m]
                require(len(valid) == 1 and int(valid[0][1]) >= 20 and int(valid[0][2]) >= 20
                        and int(valid[0][3]) < int(valid[0][1]) and int(valid[0][4]) < int(valid[0][2]),
                        f'{case} {viewport} {part} dual pixels and restoration')
            for cycle in (0, 1):
                marker = f'CAMP_VISIBILITY_RESTORED name={case} viewport={viewport} cycle={cycle} expected={expected}'
                require(messages.count(marker) == 1, f'{case} {viewport} visibility cycle {cycle}')

    # Run the existing native lease verifier independently of all other gates.
    # Isolated Python ignores PYTHONOPTIMIZE, preserving its assert checks.
    lease = subprocess.run([sys.executable, '-I', str(Path(__file__).with_name('verify_lease_log.py')),
                            str(log_path), '50' if phase == 'offline' else '3'], check=False)
    require(lease.returncode == 0, 'native lease lifecycle')
    for error in errors:
        print(f'EVIDENCE_GATE_FAIL {phase}: {error}', file=sys.stderr)
    if errors:
        return 1
    print(f'EVIDENCE_GATES_PASS phase={phase}')
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=('offline', 'online'))
    parser.add_argument('root', type=Path)
    args = parser.parse_args()
    try:
        return verify(args.phase, args.root)
    except (OSError, UnicodeError) as exc:
        print(f'EVIDENCE_GATE_FAIL {args.phase}: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
