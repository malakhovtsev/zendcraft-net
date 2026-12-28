import React from 'react';
import styles from './Flag.module.css';

function FlagBase({ src, alt }: { src: string; alt: string }) {
  return (
    <img
      src={src}
      alt={alt}
      width={61}
      height={39}
      className={styles.flagImage}
      loading="lazy"
    />
  );
}

const Flag = {
  DE: () => <FlagBase src="/images/flags/de.png" alt="🇩🇪" />,
  US: () => <FlagBase src="/images/flags/us.png" alt="🇺🇸" />,
  FI: () => <FlagBase src="/images/flags/fi.png" alt="🇫🇮" />,
  // A globe, for a Realm, which runs wherever its players are (wool like the others)
  EARTH: () => <FlagBase src="/images/flags/earth.png" alt="🌍" />,
};

export default Flag;