import { Sandbox } from '@vercel/sandbox'
import {
    clip, SandboxUnavailableError, type CodeExecutor, type ExecutionLimits,
    type ExecutionRequest, type ExecutionResult,
} from './types'

// This fixed launcher runs only inside the disposable VM. The program is a
// separate file and runs as nobody, without access to the launcher's files.
// File-backed output prevents an unbounded stdout stream reaching Next.js.
const LAUNCH = String.raw`
import json, os, pwd, resource, shutil, signal, subprocess, sys, tempfile, time
language, cpu, wall, memory = sys.argv[1:]
cpu, wall, memory = int(cpu), int(wall), int(memory)
user = pwd.getpwnam('nobody')
exe = shutil.which('python3' if language == 'python' else 'node')
if not exe:
    raise RuntimeError('Interpreter missing')
args = [exe, '-I', '/tmp/main.py'] if language == 'python' else [exe, '--max-old-space-size=' + str(memory // 1024), '/tmp/main.js']
def limits():
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu + 1))
    resource.setrlimit(resource.RLIMIT_FSIZE, (65536, 65536))
    resource.setrlimit(resource.RLIMIT_NPROC, (32, 32))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    if language == 'python':
        resource.setrlimit(resource.RLIMIT_AS, (memory * 1024, memory * 1024))
os.chmod(args[-1], 0o644)
with open('/tmp/input', 'rb') as inp, tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
    start = time.monotonic()
    proc = subprocess.Popen(args, cwd='/tmp', stdin=inp, stdout=out, stderr=err,
        user=user.pw_uid, group=user.pw_gid, extra_groups=[], env={'PATH': '/usr/bin:/bin'},
        start_new_session=True, preexec_fn=limits)
    status = None
    while proc.poll() is None:
        if time.monotonic() - start > wall:
            status = 'time_limit'
        try:
            with open('/proc/%d/statm' % proc.pid) as f:
                if int(f.read().split()[1]) * os.sysconf('SC_PAGE_SIZE') > memory * 1024:
                    status = 'memory_limit'
        except (OSError, IndexError):
            pass
        if status:
            proc.kill()
            break
        time.sleep(0.02)
    code = proc.wait()
    elapsed = round((time.monotonic() - start) * 1000)
    out.seek(0)
    err.seek(0)
    stderr = err.read().decode(errors='replace')
    if not status:
        if code == -signal.SIGXCPU:
            status = 'time_limit'
        elif code and ('MemoryError' in stderr or 'heap out of memory' in stderr):
            status = 'memory_limit'
        else:
            status = 'ok' if code == 0 else 'runtime_error'
    print(json.dumps(dict(status=status, stdout=out.read().decode(errors='replace'), stderr=stderr,
        timeMs=elapsed, memoryKb=resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss, exitCode=code)))
`

async function execute(request: ExecutionRequest, limits: ExecutionLimits): Promise<ExecutionResult> {
    const vm = await Sandbox.create({
        image: 'vercel/sandbox/universal',
        networkPolicy: 'deny-all',
        persistent: false,
        resources: { vcpus: 1 },
        timeout: (limits.wallTimeSeconds + 20) * 1000,
    })
    try {
        await vm.writeFiles([
            { path: request.language === 'python' ? '/tmp/main.py' : '/tmp/main.js', content: Buffer.from(request.source) },
            { path: '/tmp/input', content: Buffer.from(request.stdin) },
        ])
        const command = await vm.runCommand({
            cmd: 'python3',
            args: ['-I', '-c', LAUNCH, request.language, String(limits.cpuTimeSeconds),
                String(limits.wallTimeSeconds), String(limits.memoryKb)],
            // Only the fixed launcher needs permission to drop to the nobody account.
            sudo: true,
        })
        if (command.exitCode !== 0) throw new Error('Sandbox launcher failed')
        const result: ExecutionResult = JSON.parse(await command.stdout())
        return { ...result, stdout: clip(result.stdout), stderr: clip(result.stderr) }
    } finally {
        await vm.stop().catch(() => console.warn('Sandbox cleanup deferred to VM timeout'))
    }
}

export class VercelExecutor implements CodeExecutor {
    readonly name = 'vercel'
    async run(requests: ExecutionRequest[], limits: ExecutionLimits) {
        const results: ExecutionResult[] = []
        try {
            // Separate VMs keep hidden inputs isolated. Bound concurrency and
            // finish cleanup for the current pair before starting another.
            for (let i = 0; i < requests.length; i += 2) {
                const batch = await Promise.allSettled(requests.slice(i, i + 2).map(r => execute(r, limits)))
                for (const item of batch) {
                    if (item.status === 'rejected') throw item.reason
                    results.push(item.value)
                }
            }
            return results
        } catch (cause) {
            const status = (cause as { response?: { status?: number } })?.response?.status
            console.error('Vercel Sandbox failed', status ?? (cause instanceof Error ? cause.name : 'unknown'))
            throw new SandboxUnavailableError('The isolated code runner is unavailable.', { cause })
        }
    }
}
