/** The campus panel beside the sign-in and sign-up forms. Hidden on phones. */
export function CampusStory() {
  return (
    <section className="login-story" aria-label="JCET campus">
      <div className="login-institution">
        <img
          src="/assets/jcet-logo.png"
          alt="JGI — JCET institutional logo"
          width="56"
          height="56"
        />
        <div>
          <p>
            Jain College of Engineering
            <br />
            and Technology
          </p>
          <span>Hubballi, Karnataka</span>
        </div>
      </div>
      <div className="login-story-copy">
        <h2>
          People at the heart
          <br />
          of our campus.
        </h2>
        <p>
          A connected workspace for the people
          <br className="hidden xl:block" /> who make academic excellence
          possible.
        </p>
      </div>
      <div className="login-campus">
        <picture>
          <source media="(width >= 768px)" srcSet="/assets/jcet-campus.png" />
          <img
            src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
            alt="JCET Hubballi campus architectural visual"
            width="656"
            height="305"
          />
        </picture>
        <div>
          <span>OUR CAMPUS. OUR PEOPLE.</span>
          <p>One institution. One connected team.</p>
        </div>
      </div>
      <div className="login-story-footer">
        <span>JCET HUBBALLI</span>
        <span>Established 2017 · CET E265</span>
      </div>
    </section>
  );
}
