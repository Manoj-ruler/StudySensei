import { afterEach, expect, it, vi } from 'vitest'
import { Sandbox } from '@vercel/sandbox'
import { VercelExecutor } from '@/server/sandbox/vercel'
import { sandboxProvider, SUBMISSION_LIMITS } from '@/server/sandbox'

vi.mock('@vercel/sandbox', () => ({ Sandbox: { create: vi.fn() } }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('uses Vercel on hosted deployments while respecting configured providers', () => {
    vi.stubEnv('VERCEL', '1')
    for (const name of ['SANDBOX_PROVIDER','JUDGE0_URL','JUDGE0_API_KEY']) vi.stubEnv(name, undefined)
    expect(sandboxProvider()).toBe('vercel')
    vi.stubEnv('JUDGE0_URL','https://example.test')
    expect(sandboxProvider()).toBe('judge0')
    vi.stubEnv('SANDBOX_PROVIDER','piston')
    expect(sandboxProvider()).toBe('piston')
})

const input = { language: 'python' as const, source: 'print(773)', stdin: 'case1' }
function fakeVm(exitCode: number) {
    const vm = {
        writeFiles: vi.fn(),
        runCommand: vi.fn().mockResolvedValue({ exitCode, stdout: async () => JSON.stringify({ status:'ok', stdout:'773', stderr:'' }) }),
        stop: vi.fn().mockResolvedValue({}),
    }
    vi.mocked(Sandbox.create).mockResolvedValueOnce(vm as unknown as Awaited<ReturnType<typeof Sandbox.create>>)
    return vm
}

it('keeps each input in a disposable offline VM and user source out of launcher arguments', async () => {
    const first = fakeVm(0)
    const second = fakeVm(0)
    const runs = await new VercelExecutor().run([input, { ...input, stdin: 'case2' }], SUBMISSION_LIMITS)
    expect(runs.map(r => r.stdout)).toEqual(['773','773'])
    expect(Sandbox.create).toHaveBeenCalledTimes(2)
    expect(Sandbox.create).toHaveBeenCalledWith(expect.objectContaining({ networkPolicy: 'deny-all', persistent: false }))
    expect(first.writeFiles.mock.calls[0][0][1].content.toString()).toBe('case1')
    expect(second.writeFiles.mock.calls[0][0][1].content.toString()).toBe('case2')
    expect(JSON.stringify(first.runCommand.mock.calls)).not.toContain(input.source)
    expect(first.stop).toHaveBeenCalledOnce()
    expect(second.stop).toHaveBeenCalledOnce()
})

it('closes the VM and refuses to grade on launcher failure', async () => {
    const vm = fakeVm(1)
    await expect(new VercelExecutor().run([input], SUBMISSION_LIMITS)).rejects.toMatchObject({ name:'SandboxUnavailableError' })
    expect(vm.stop).toHaveBeenCalledOnce()
})
