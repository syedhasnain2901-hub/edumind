interface LoaderProps {
  label?: string;
  fullScreen?: boolean;
}

export function Loader({ label = 'Loading...', fullScreen = false }: LoaderProps) {
  const inner = (
    <div className="flex flex-col items-center justify-center text-center gap-md py-xl">
      <div className="relative w-14 h-14 flex items-center justify-center">
        <span className="absolute inset-0 rounded-full border-4 border-secondary/30" />
        <span className="absolute inset-0 rounded-full border-4 border-transparent border-t-primary animate-spin" />
        <img
          src="/assets/logo.png"
          alt=""
          className="w-7 h-7 rounded-sm object-cover"
          aria-hidden="true"
        />
      </div>
      <p className="font-label text-label-lg text-on-surface">{label}</p>
    </div>
  );

  if (fullScreen) {
    return (
      <div className="min-h-screen w-full bg-surface flex items-center justify-center p-lg">
        {inner}
      </div>
    );
  }

  return inner;
}
