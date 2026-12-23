export function ModernFireplaceRoom() {
  return (
    <section
      aria-label="Modern Wood Shelf Stage"
      className="relative mb-6 overflow-hidden rounded-2xl border border-[#5B432E] bg-[#9E7E5F] shadow-sm dark:border-[#35271d]"
    >
      <div className="relative w-full aspect-[4/3] sm:aspect-[16/10] max-h-[640px] overflow-hidden select-none bg-[#9E7E5F]">
        {/* Uniform warm wooden shelf stage with lamp and sculptures */}
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{
            backgroundImage: "url('/assets/aistudio/IMG_6261_798829d5.jpeg')",
          }}
        />
      </div>
    </section>
  );
}
