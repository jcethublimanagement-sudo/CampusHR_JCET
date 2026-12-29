import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import policy from './policy.json';

/** The public pages anyone can read without signing in. */
export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [title]);
  return (
    <main className="min-h-dvh bg-background px-5 py-6 sm:py-10">
      <title>{`${title} · CampusHR`}</title>
      <div className="mx-auto flex max-w-2xl flex-col gap-8">
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <div className="login-brand text-lg">
            <span className="brand-symbol size-9" aria-hidden="true">
              <ShieldCheck />
            </span>
            <span>
              Campus<span className="brand-hr">HR</span>
            </span>
          </div>
          <Link
            to="/login"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-interactive underline-offset-4 hover:underline"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Sign in
          </Link>
        </div>
        <header className="flex flex-col gap-3">
          <h1
            ref={heading}
            tabIndex={-1}
            className="outline-none text-3xl font-semibold text-balance"
          >
            {title}
          </h1>
          <div className="text-pretty text-muted-foreground">{intro}</div>
          <p className="text-sm text-muted-foreground">
            Last updated {policy.updated}
          </p>
        </header>
        {children}
        <footer className="border-t pt-5 text-sm text-muted-foreground">
          Jain College of Engineering and Technology, Hubballi
        </footer>
      </div>
    </main>
  );
}

export function LegalSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 leading-relaxed [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-2 [&_ul]:pl-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Stands out until the college decides; the live build refuses to ship it. */
export function RecordsKeptFor() {
  return policy.recordsKeptFor ? (
    <strong>{policy.recordsKeptFor}</strong>
  ) : (
    <mark className="rounded bg-warning/20 px-1 font-medium text-foreground">
      [not decided yet]
    </mark>
  );
}

const linkClass =
  'font-medium break-words text-interactive underline underline-offset-4';

export function ContactDetails() {
  return (
    <p>
      Email{' '}
      <a className={linkClass} href={`mailto:${policy.contactEmail}`}>
        {policy.contactEmail}
      </a>{' '}
      or call the college office on{' '}
      <a
        className={linkClass}
        href={`tel:${policy.contactPhone.replace('-', '')}`}
      >
        {policy.contactPhone}
      </a>
      .
    </p>
  );
}

export function LegalLink({ to, children }: { to: string; children: string }) {
  return (
    <Link className={linkClass} to={to}>
      {children}
    </Link>
  );
}
