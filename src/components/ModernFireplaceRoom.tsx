export function ModernFireplaceRoom() {
  return (
    <section
      aria-label="Uniform Wooden Shelf and Decorative Stage"
      className="relative mb-6 overflow-hidden rounded-2xl border border-[#5B432E] bg-[#9E7E5F] shadow-xl"
    >
      <div className="relative w-full overflow-hidden select-none bg-[#9E7E5F]">
        {/* Uniform Wooden Shelf Stage Image matching IMG_6261 */}
        <div
          className="relative w-full aspect-[4/3] sm:aspect-[16/10] max-h-[620px] bg-cover bg-center overflow-hidden"
          style={{
            backgroundImage: "url('/assets/aistudio/IMG_6261_798829d5.jpeg')",
          }}
        />
      </div>
    </section>
  );
}
