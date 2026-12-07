import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export class AcpClient {
    constructor(python, adapter, onUpdate) {
        this.nextId = 0;
        this.pending = new Map();
        this.child = spawn(python, ['-u', adapter], { windowsHide: true, stdio: ['pipe','pipe','ignore'] });
        const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
        const fail = error => {
            this.failure = error;
            for (const job of this.pending.values()) job.reject(error);
            this.pending.clear();
        };
        this.child.on('error', fail);
        this.child.stdin.on('error', fail);
        this.child.on('close', code => fail(new Error('Freehand process exited (' + code + ').')));
        lines.on('line', line => {
            try {
                const msg = JSON.parse(line);
                if (msg.method === 'session/update') { onUpdate(msg.params.update); return; }
                const job = this.pending.get(msg.id);
                if (!job) return;
                this.pending.delete(msg.id);
                if (msg.error) job.reject(Object.assign(new Error(msg.error.message), {data:msg.error.data}));
                else job.resolve(msg.result);
            } catch (error) { fail(error); this.close(); }
        });
    }
    request(method, params) {
        if (this.failure) return Promise.reject(this.failure);
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.child.stdin.write(JSON.stringify({jsonrpc:'2.0', id, method, params}) + '\n');
        });
    }
    cancel(sessionId) {
        if (this.child.stdin.writable) this.child.stdin.write(JSON.stringify({jsonrpc:'2.0', method:'session/cancel', params:{sessionId}}) + '\n');
    }
    close() {
        if (this.closing) return;
        this.closing = true;
        this.child.stdin.end();
        if (this.child.exitCode !== null || this.child.signalCode) return;
        const deadline = setTimeout(() => this.child.kill(), 8000);
        deadline.unref();
        this.child.once('close', () => clearTimeout(deadline));
    }
}
