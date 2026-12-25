export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-blush px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/bbm-mark.png" alt="" className="h-10 w-10 rounded" />
          <div>
            <p className="font-display text-2xl font-extrabold tracking-wide">NEXORA</p>
            <p className="text-xs text-muted">Bangalore Brand Marketing</p>
          </div>
        </div>
        <div className="rounded-lg border border-line bg-white p-6 shadow-sm">{children}</div>
      </div>
    </main>
  );
}
