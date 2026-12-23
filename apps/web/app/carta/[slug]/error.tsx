'use client';

export default function CartaError({ reset }: { reset: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <h1 className="text-2xl text-fg">No pudimos abrir la carta</h1>
        <p className="mx-auto mt-3 max-w-sm text-muted">Vuelve a intentarlo en unos segundos.</p>
        <button onClick={reset} className="mt-6 rounded-full bg-fg px-6 py-3 text-sm font-semibold text-white">Reintentar</button>
      </div>
    </main>
  );
}
