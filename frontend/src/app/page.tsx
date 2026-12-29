import Hint from '@/components/ui/Hint/Hint';

export default function MainPage() {
  return (
    <main style={{ padding: '2rem', textAlign: 'center' }}>
      <h2>Welcome to ZendCraft</h2>
      <br></br>
      <p>Your friendly Minecraft Java servers and Bedrock Realm</p>
      <br></br>
      <p>Everything here is <b>ONLY</b> for <b>whitelisted friends</b></p>
      <br></br>
      <p>Make sure to check <b>each one</b> we have with <b>buttons under the logo</b></p>
      <br></br>
      <p>
        Words with a dotted underline, like{' '}
        <Hint text="Just like this! On server pages they explain statuses, list mods, gamerules and more.">
          <b>this one</b>
        </Hint>
        , show more when you hover over them (or tap on a phone)
      </p>
      <br></br>
      <p>You can get whitelisted and instructions on how to join servers are on Discord</p>
      <br></br>
      <p><strong><a href="https://discord.gg/McyvbNsrED" target="_blank">Discord Server Link</a></strong></p>
    </main>
  );
}
