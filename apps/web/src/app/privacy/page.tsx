import type { Metadata } from "next";
import Link from "next/link";
import Logo from "@/app/Logo";
import styles from "./privacy.module.css";

export const metadata: Metadata = { title: "Privacy · Treximos" };
export const dynamic = "force-dynamic"; // the address to write to is set on the server

export default function Privacy() {
  const contact = process.env.CONTACT_EMAIL;
  return (
    <main className={styles.page}>
      <p>
        <Link href="/">
          <Logo />
        </Link>
      </p>
      <h1>Privacy</h1>
      <p>Treximos is a small, invite-only app that shows you your year of running. It isn&apos;t part of Intervals.icu, Garmin or Strava, or endorsed by them.</p>

      <h2>What we keep</h2>
      <ul>
        <li>Your email address, your password in a form nobody can read back, and the name you give us.</li>
        <li>Your activities from Intervals.icu, once you connect it: dates, names, distances, times, heart rate, pace, power and routes. We ask only to read them.</li>
        <li>Or, if you bring in your own Garmin file instead, the same details from the activities in it, along with each run&apos;s second-by-second readings. The file is opened on your own device, and nothing else in it, like your sleep, is sent to us.</li>
        <li>What we work out from those, like your races, weather and maps.</li>
      </ul>

      <h2>What it&apos;s for</h2>
      <p>Showing your running back to you, and nothing else. There are no adverts, nothing is sold, and none of it is used to train AI.</p>

      <h2>Who else sees it</h2>
      <ul>
        <li>Nobody, unless you make a link to share your year. You choose what the link leaves out, and you can turn it off at any time.</li>
        <li>To get the weather, we send a weather service roughly where and when a run was. To draw maps, we ask OpenStreetMap for the area around one. Neither is told who you are.</li>
        <li>It&apos;s all kept on one rented server, which the person who runs Treximos looks after.</li>
      </ul>

      <h2>Stopping</h2>
      <p>Disconnect in your account and we stop reading from Intervals.icu straight away. What&apos;s already here stays until you ask for it to be deleted. Ask, and we delete everything about you.</p>
      <p>{contact ? <>Write to <a href={`mailto:${contact}`}>{contact}</a>.</> : "Ask the person who sent you your invite."}</p>
    </main>
  );
}
