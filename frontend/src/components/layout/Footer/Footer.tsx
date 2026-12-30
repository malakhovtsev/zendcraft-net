import styles from './Footer.module.css';

const Footer = () => {
  return (
    <footer className={styles.footer}>
      © {new Date().getFullYear()} ZendCraft.net. All rights reserved.
      <p className={styles.disclaimer}>
        A free, non-commercial project for a community of friends.
        <br />
        Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
        Other logos belong to their owners and only show where each server can be played.
      </p>
    </footer>
  );
};

export default Footer;
