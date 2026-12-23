export function ModernFireplaceRoom() {
  return (
    <section
      aria-label="Modern Fireplace Living Room"
      className="relative mb-6 overflow-hidden rounded-2xl border border-[#b8b1a3] bg-[#0d0d0d] shadow-sm dark:border-[#2c322e]"
    >
      <div
        className="relative w-full aspect-[16/9] max-h-[620px] bg-cover bg-center overflow-hidden"
        style={{
          backgroundImage: "url('/assets/aistudio/IMG_6258_40a1f191.png')",
        }}
      >
        {/* THE FIREPLACE EFFECT: Positioned right over the fireplace hearth in the image */}
        <div
          className="absolute pointer-events-none mix-blend-screen opacity-85 overflow-hidden"
          style={{
            left: '49.3%',
            top: '57.5%',
            width: '11.5%',
            height: '11%',
            transform: 'translate(-50%, -50%)',
          }}
          aria-hidden="true"
        >
          {/* Dynamic flickering fire glow layer */}
          <div
            className="absolute bottom-0 left-[10%] right-[10%] h-[90%]"
            style={{
              background:
                'radial-gradient(circle at bottom, rgba(255, 120, 10, 0.8) 10%, rgba(255, 60, 0, 0.4) 40%, rgba(255, 30, 0, 0) 80%)',
              filter: 'blur(8px)',
              animation: 'fireHearthFlickerGlow 1.4s infinite alternate ease-in-out',
            }}
          />

          {/* Rising moving embers & flame sparks inside the firebox */}
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '20%',
              width: '4px',
              height: '4px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 2.2s infinite ease-out',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '35%',
              width: '5px',
              height: '5px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 1.8s infinite ease-out 0.4s',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '55%',
              width: '3px',
              height: '3px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 2.5s infinite ease-out 0.8s',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '68%',
              width: '4px',
              height: '4px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 2s infinite ease-out 1.2s',
            }}
          />
          <div
            className="absolute bottom-[5%] rounded-full"
            style={{
              left: '45%',
              width: '6px',
              height: '5px',
              background: '#ffaa33',
              boxShadow: '0 0 8px #ff5500',
              animation: 'fireHearthRiseEmber 1.5s infinite ease-out 0.2s',
            }}
          />
        </div>
      </div>
    </section>
  );
}
