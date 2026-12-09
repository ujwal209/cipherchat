import { Link } from "@tanstack/react-router";
import { ArrowRight, CircleDashed, MessageCircle, UsersRound } from "lucide-react";
import { useAccount } from "@/components/auth/account-provider";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";

const features = [
  { title: "Chats and calls", text: "Send messages and files, or talk one-to-one over voice and video.", Icon: MessageCircle },
  { title: "Groups", text: "Bring people together with invite links, member roles, and shared conversations.", Icon: UsersRound },
  { title: "Stories", text: "Share text, photos, and videos that disappear after 24 hours.", Icon: CircleDashed },
];

export function LandingPage() {
  const { profile } = useAccount();
  const primary = profile ? "/chats" : "/register";
  const action = profile ? "Open workspace" : "Create an account";

  return <div className="landing editorial-landing">
    <header className="landing-header">
      <div className="landing-container landing-nav">
        <Link to="/" aria-label="CipherChat home"><Brand /></Link>
        <nav aria-label="Main navigation">
          <a href="#features" className="landing-feature-link">Features</a>
          {!profile && <Button variant="ghost" asChild><Link to="/login">Sign in</Link></Button>}
          <Button size="small" asChild><Link to={primary}>{profile ? "Open workspace" : "Sign up"}</Link></Button>
        </nav>
      </div>
    </header>
    <main>
      <section className="landing-container landing-hero" aria-labelledby="landing-title">
        <div className="landing-copy">
          <h1 id="landing-title">Messaging for the people in your life</h1>
          <p>Chat with a friend, make plans with a group, or share a story. Pick up the conversation from your browser.</p>
          <div className="landing-actions">
            <Button asChild><Link to={primary}>{action}<ArrowRight size={17} /></Link></Button>
            {!profile && <Button variant="outline" asChild><Link to="/login">Sign in</Link></Button>}
          </div>
        </div>
        <img className="landing-photo" src="/images/friends-cafe.webp" width={1200} height={800}
          alt="Three friends smiling as they look at a phone together in a café" fetchPriority="high" />
      </section>
      <section id="features" className="landing-container landing-features" aria-labelledby="landing-features-title">
        <h2 id="landing-features-title">What you can do in CipherChat</h2>
        <div className="landing-feature-grid">
          {features.map(({ title, text, Icon }) => <article className="landing-feature" key={title}>
            <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
            <h3>{title}</h3><p>{text}</p>
          </article>)}
        </div>
      </section>
      <section className="landing-container landing-group" aria-labelledby="landing-group-title">
        <img src="/images/friends-coffee.webp" width={900} height={1350} loading="lazy"
          alt="Two friends talking over coffee outdoors" />
        <div>
          <h2 id="landing-group-title">Get the group together</h2>
          <p>Give your group a name and a photo, then invite people to join. Keep the plan, the conversation, and the photos together.</p>
          <Button variant="outline" asChild><Link to={profile ? "/groups/new" : "/register"}>{profile ? "Create a group" : "Get started"}<ArrowRight size={16} /></Link></Button>
        </div>
      </section>
    </main>
    <footer className="landing-footer">
      <div className="landing-container">
        <Link to="/" aria-label="CipherChat home"><Brand /></Link>
        <Button variant="ghost" asChild><Link to={profile ? "/chats" : "/login"}>{profile ? "Open workspace" : "Sign in"}<ArrowRight size={15} /></Link></Button>
      </div>
    </footer>
  </div>;
}
