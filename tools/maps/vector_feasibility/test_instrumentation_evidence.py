#!/usr/bin/env python3
"""Synthetic negative controls only: never write into the real evidence directory."""
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PACK = 'bushmesh-vic-high-country-vector-v2-carto-v1'
TEST = 'I BushMeshVectorTest: '
LEASE = 'I BushMeshVectorLease: '


def fixture(phase):
    rows = ['I BushMeshVector: SDK_INITIALISED_NETWORK_GUARD_INSTALLED', TEST + 'VECTOR_READY pack=openmaptiles']
    cases = ('tippecanoe', 'tippecanoe-night', 'planetiler-offline', 'planetiler-night') if phase == 'offline' else ('tippecanoe', 'planetiler-online')
    if phase == 'offline':
        rows += [TEST + 'VECTOR_FEASIBILITY_INSTRUMENTATION_PASS cycles=50']
        rows += [TEST + f'VECTOR_LIFECYCLE {i}' for i in range(1, 51)]
    for i in range(50 if phase == 'offline' else 3):
        handle = f'fixture-{i}'
        if i == 0:
            rows.append(LEASE + f'CANONICAL_LEASE_PINNED handle={handle}')
        rows.append(LEASE + f'ACQUIRE handle={handle} pack=' + (PACK if i == 0 else 'high-country-fixture-v1'))
        rows += [LEASE + f'{event} handle={handle}' for event in ('BIND', 'NATIVE_DESTROYED', 'RELEASED')]
        if i == 0:
            rows.append(LEASE + f'CANONICAL_LEASE_CLOSED handle={handle}')
    for case in cases:
        for kind in ('labels', 'sprites'):
            rows.append(TEST + f'VISIBLE_SYMBOL_PROOF {case} instance=1 kind={kind} changed=85 restoredDiff=0')
        if case.startswith('planetiler-'):
            for viewport, name in (('dense', 'High Country Holiday Park'), ('sparse', 'King Hut - Alpine NP')):
                for part in ('icon', 'text'):
                    rows.append(TEST + f'CAMP_PIXEL_PROOF name={case} viewport={viewport} part={part} expected={name} textureChanged=85 sdkChanged=85 textureRestored=0 sdkRestored=0')
                for cycle in (0, 1):
                    rows.append(TEST + f'CAMP_VISIBILITY_RESTORED name={case} viewport={viewport} cycle={cycle} expected={name}')
    return rows


def main():
    passed = rejected = 0
    with tempfile.TemporaryDirectory(prefix='bushmesh-evidence-selftest-') as directory:
        root = Path(directory)
        for phase in ('offline', 'online'):
            rows = fixture(phase)
            log = root / f'logcat-{phase}.txt'
            instrumentation = root / f'instrumentation-{phase}.txt'

            def run(label, candidate, success=False, result='OK (1 test)\n', missing=False):
                nonlocal passed, rejected
                instrumentation.write_text(result)
                log.write_text('\n'.join(candidate) + '\n')
                if missing:
                    log.unlink()
                proc = subprocess.run([sys.executable, '-I', str(HERE / 'verify_instrumentation_evidence.py'), phase, str(root)],
                                      capture_output=True, text=True)
                if (proc.returncode == 0) != success:
                    raise RuntimeError(f'{phase} {label}: expected success={success}\n{proc.stdout}\n{proc.stderr}')
                if success:
                    if f'EVIDENCE_GATES_PASS phase={phase}' not in proc.stdout:
                        raise RuntimeError('missing positive-control completion marker')
                    passed += 1
                else:
                    if 'EVIDENCE_GATE_FAIL' not in proc.stderr:
                        raise RuntimeError(f'{phase} {label}: no attributable gate failure\n{proc.stderr}')
                    rejected += 1
                print(f'SYNTHETIC_CONTROL {phase} {label}: {"PASS" if success else "REJECTED"}')

            run('complete fixture', rows, success=True)
            for i, row in enumerate(rows):
                if any(marker in row for marker in ('CAMP_PIXEL_PROOF ', 'CAMP_VISIBILITY_RESTORED ', 'VISIBLE_SYMBOL_PROOF ')):
                    run('missing ' + row, rows[:i] + rows[i+1:])
            run('wrong package identity', [row.replace(PACK, PACK + '-wrong') for row in rows])
            run('missing network guard', [row for row in rows if 'SDK_INITIALISED_NETWORK_GUARD_INSTALLED' not in row])
            run('unexpected external request', rows + ['E BushMeshVector: REMOTE_MAP_REQUEST_BLOCKED'])
            run('unreleased native lease', [row for row in rows if row != LEASE + 'RELEASED handle=fixture-1'])
            run('missing canonical close', [row for row in rows if 'CANONICAL_LEASE_CLOSED' not in row])
            run('invalid icon/text pixels', [row.replace('sdkChanged=85', 'sdkChanged=19') for row in rows])
            run('invalid restoration', [row.replace('textureRestored=0', 'textureRestored=85') for row in rows])
            run('failed instrumentation despite success text', rows, result='OK (1 test)\nFAILURES!!!\n')
            run('missing log', rows, missing=True)
            if phase == 'offline':
                run('missing cycle', [row for row in rows if row != TEST + 'VECTOR_LIFECYCLE 50'])
                run('missing offline completion', [row for row in rows if 'VECTOR_FEASIBILITY_INSTRUMENTATION_PASS' not in row])
    print(f'EVIDENCE_GATE_NEGATIVE_CONTROLS_PASS positives={passed} rejected={rejected}')


if __name__ == '__main__':
    main()
