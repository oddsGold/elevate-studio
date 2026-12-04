export default function AuthHeading({
  title,
  description,
  step,
}: {
  title: string;
  description: string;
  step?: string;
}) {
  return (
    <div className="mb-5 sm:mb-8">
      {step && (
        <p className="text-brand-500 dark:text-brand-400 mb-2 text-xs font-semibold tracking-wide uppercase">
          {step}
        </p>
      )}
      <h1 className="text-title-sm sm:text-title-md mb-2 font-semibold text-gray-800 dark:text-white/90">
        {title}
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400">{description}</p>
    </div>
  );
}
